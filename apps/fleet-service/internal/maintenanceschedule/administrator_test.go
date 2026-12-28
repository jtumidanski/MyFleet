package maintenanceschedule

import (
	"errors"
	"reflect"
	"strings"
	"testing"
	"time"

	"gorm.io/gorm"

	"github.com/jtumidanski/myfleet/packages/shared-go/server"
)

// seedOneTimeSchedule inserts an active one-time schedule and returns its id.
func seedOneTimeSchedule(t *testing.T, db *gorm.DB, vehicleID string) string {
	t.Helper()
	m, err := NewBuilder().SetVehicleID(vehicleID).SetCategoryID("c1").
		SetRecurrenceType("mileage").SetOneTime(true).SetDuePoint(time.Time{}, 60000).Build()
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	created, err := NewAdministrator(db).Insert(m)
	if err != nil {
		t.Fatalf("insert: %v", err)
	}
	return created.ID()
}

// AdvanceTx's mutual exclusion does not rest on its in-Go `if !m.Active()` check —
// that check is only a fast path, and under READ COMMITTED two concurrent
// completions both pass it. The guarantee is that the closing UPDATE re-asserts
// `active`, so a row deactivated since the SELECT matches zero rows and the
// whole completion transaction fails with server.ErrValidation.
//
// This test stages that window deterministically: it deactivates the row and
// then calls the write directly, which is exactly the state the losing
// transaction finds after the winner commits.
//
// What it does NOT cover: the row lock. The package's harness is sqlite
// in-memory, which has no SELECT ... FOR UPDATE and cannot schedule two
// concurrent writers, so the Postgres-only locking clause and the real
// interleaving are unproven here by construction.
func TestApplyAdvance_rejectsARowDeactivatedSinceTheSelect(t *testing.T) {
	db := newCompletionDB(t)
	vehicleID := seedVehicle(t, db, 40000)
	id := seedOneTimeSchedule(t, db, vehicleID)

	// The winning transaction's effect: the row is now inactive.
	if err := db.Table("fleet.maintenance_schedules").Where("id = ?", id).
		Update("active", false).Error; err != nil {
		t.Fatalf("deactivate: %v", err)
	}

	completedAt := time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)
	err := applyAdvance(db, id, map[string]any{
		"last_completed_date":    completedAt,
		"last_completed_mileage": 41000,
		"active":                 false,
	})
	if !errors.Is(err, server.ErrValidation) {
		t.Fatalf("want server.ErrValidation, got %v", err)
	}

	after := readSchedule(t, db, id)
	if !after.LastCompletedDate().IsZero() || after.LastCompletedMileage() != 0 {
		t.Fatalf("the losing completion must write nothing, got %v / %d",
			after.LastCompletedDate(), after.LastCompletedMileage())
	}
}

// The same write against a still-active row succeeds, so the predicate narrows
// the UPDATE rather than disabling it.
func TestApplyAdvance_writesAnActiveRow(t *testing.T) {
	db := newCompletionDB(t)
	vehicleID := seedVehicle(t, db, 40000)
	id := seedOneTimeSchedule(t, db, vehicleID)

	completedAt := time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)
	if err := applyAdvance(db, id, map[string]any{
		"last_completed_date":    completedAt,
		"last_completed_mileage": 41000,
		"active":                 false,
	}); err != nil {
		t.Fatalf("applyAdvance on an active row: %v", err)
	}

	after := readSchedule(t, db, id)
	if !after.LastCompletedDate().Equal(completedAt) || after.LastCompletedMileage() != 41000 {
		t.Fatalf("completion not written, got %v / %d",
			after.LastCompletedDate(), after.LastCompletedMileage())
	}
	if after.Active() {
		t.Fatal("a completed one-time schedule must be deactivated")
	}
}

// End to end through AdvanceTx: a second completion of an already-completed
// one-time schedule is refused. The in-Go guard reports it here, but the
// conditional UPDATE would refuse it just the same.
func TestAdvanceTx_refusesASecondCompletion(t *testing.T) {
	db := newCompletionDB(t)
	vehicleID := seedVehicle(t, db, 40000)
	id := seedOneTimeSchedule(t, db, vehicleID)
	admin := NewAdministrator(db)

	completedAt := time.Date(2026, 3, 1, 0, 0, 0, 0, time.UTC)
	if err := admin.Advance(id, completedAt, 41000); err != nil {
		t.Fatalf("first completion: %v", err)
	}
	err := admin.Advance(id, completedAt.AddDate(0, 0, 1), 42000)
	if !errors.Is(err, server.ErrValidation) {
		t.Fatalf("want server.ErrValidation on the second completion, got %v", err)
	}

	after := readSchedule(t, db, id)
	if after.LastCompletedMileage() != 41000 {
		t.Fatalf("the refused completion must not overwrite the first: %d", after.LastCompletedMileage())
	}
}

// seedAdvanceable inserts an active 5000 mi schedule last completed at 60000,
// so it is due at 65000.
func seedAdvanceable(t *testing.T, db *gorm.DB) Model {
	t.Helper()
	m, err := NewBuilder().SetVehicleID("veh-a").SetCategoryID("cat-a").
		SetRecurrenceType("mileage").SetIntervalMiles(5000).
		SetLastCompletedDate(time.Date(2026, 4, 1, 0, 0, 0, 0, time.UTC)).
		SetLastCompletedMileage(60000).SetCurrentMileage(60000).Build()
	if err != nil {
		t.Fatalf("build: %v", err)
	}
	created, err := NewAdministrator(db).Insert(m)
	if err != nil {
		t.Fatalf("insert: %v", err)
	}
	return created
}

// readEntity reads the raw row, including a soft-deleted one.
func readEntity(t *testing.T, db *gorm.DB, id string) Entity {
	t.Helper()
	var e Entity
	if err := db.First(&e, "id = ?", id).Error; err != nil {
		t.Fatalf("read entity: %v", err)
	}
	return e
}

func advanceTarget() AdvanceTarget {
	return AdvanceTarget{
		VehicleID:  "veh-a",
		CategoryID: "cat-a",
		Point:      ServicePoint{Date: time.Date(2026, 10, 26, 0, 0, 0, 0, time.UTC), Mileage: 64600},
		Odometer:   70000,
	}
}

func advanceMatching(db *gorm.DB, id string, target AdvanceTarget) error {
	return db.Transaction(func(tx *gorm.DB) error {
		return NewAdministrator(db).AdvanceMatchingTx(tx, id, target)
	})
}

// Status is judged against the odometer, not the service mileage: at 70000 the
// new due point of 69600 has already passed.
func TestAdvanceMatchingTx_advances(t *testing.T) {
	db := newCompletionDB(t)
	s := seedAdvanceable(t, db)
	target := advanceTarget()

	if err := advanceMatching(db, s.ID(), target); err != nil {
		t.Fatalf("advance: %v", err)
	}

	after := readSchedule(t, db, s.ID())
	if !after.LastCompletedDate().Equal(target.Point.Date) || after.LastCompletedMileage() != 64600 {
		t.Fatalf("last completed = %v / %d", after.LastCompletedDate(), after.LastCompletedMileage())
	}
	if after.NextDueMileage() != 69600 {
		t.Fatalf("next_due_mileage = %d want 69600", after.NextDueMileage())
	}
	if after.Status() != "overdue" {
		t.Fatalf("status = %q want overdue", after.Status())
	}
}

func TestAdvanceMatchingTx_refuses(t *testing.T) {
	setColumn := func(column string, value any) func(*testing.T, *gorm.DB, string) {
		return func(t *testing.T, db *gorm.DB, id string) {
			t.Helper()
			if err := db.Model(&Entity{}).Where("id = ?", id).Update(column, value).Error; err != nil {
				t.Fatalf("seed %s: %v", column, err)
			}
		}
	}
	cases := []struct {
		name   string
		seed   func(*testing.T, *gorm.DB, string)
		id     string // overrides the seeded id when set
		mutate func(*AdvanceTarget)
	}{
		{name: "unknown id", id: "nope"},
		{name: "other vehicle", mutate: func(a *AdvanceTarget) { a.VehicleID = "veh-b" }},
		{name: "other category", mutate: func(a *AdvanceTarget) { a.CategoryID = "cat-b" }},
		{name: "inactive", seed: setColumn("active", false)},
		{name: "soft deleted", seed: setColumn("deleted_at", time.Date(2026, 5, 1, 0, 0, 0, 0, time.UTC))},
		{name: "ineligible point", mutate: func(a *AdvanceTarget) { a.Point.Mileage = 0 }},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			db := newCompletionDB(t)
			s := seedAdvanceable(t, db)
			if tc.seed != nil {
				tc.seed(t, db, s.ID())
			}
			before := readEntity(t, db, s.ID())
			id := s.ID()
			if tc.id != "" {
				id = tc.id
			}
			target := advanceTarget()
			if tc.mutate != nil {
				tc.mutate(&target)
			}

			err := advanceMatching(db, id, target)
			if !errors.Is(err, server.ErrValidation) {
				t.Fatalf("want server.ErrValidation, got %v", err)
			}
			if after := readEntity(t, db, s.ID()); !reflect.DeepEqual(before, after) {
				t.Fatalf("a refused advance wrote the row:\nbefore %+v\nafter  %+v", before, after)
			}
		})
	}
}

// Postgres returns uuids in lowercase whatever case the caller sent.
func TestAdvanceMatchingTx_ignoresIDCase(t *testing.T) {
	db := newCompletionDB(t)
	s := seedAdvanceable(t, db)
	target := advanceTarget()
	target.VehicleID = strings.ToUpper(target.VehicleID)
	target.CategoryID = strings.ToUpper(target.CategoryID)

	if err := advanceMatching(db, s.ID(), target); err != nil {
		t.Fatalf("advance: %v", err)
	}
	if got := readSchedule(t, db, s.ID()).LastCompletedMileage(); got != 64600 {
		t.Fatalf("last_completed_mileage = %d want 64600", got)
	}
}
