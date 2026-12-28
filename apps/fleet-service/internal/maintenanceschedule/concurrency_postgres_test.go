package maintenanceschedule

import (
	"errors"
	"io"
	"os"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/sirupsen/logrus"
	"gorm.io/driver/postgres"
	"gorm.io/gorm"

	"github.com/jtumidanski/myfleet/packages/shared-go/server"

	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/maintenancerecord"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/mileage"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/vehicle"
)

// seededOdometer is above every service mileage these tests log. A lower reading
// leaves the vehicle row unlocked, so the schedule row is the only lock the two
// operations can contend on.
const seededOdometer = 90000

// newPostgresTestDB opens the Postgres instance named by FLEET_TEST_POSTGRES_DSN,
// resets the fleet schema, and migrates the tables these tests write. See the
// helper of the same name in maintenancerecord for how to run a throwaway one.
// The packages share the schema, so run them with -p 1.
func newPostgresTestDB(t *testing.T) *gorm.DB {
	t.Helper()
	dsn := os.Getenv("FLEET_TEST_POSTGRES_DSN")
	if dsn == "" {
		t.Skip("FLEET_TEST_POSTGRES_DSN not set; skipping Postgres concurrency test")
	}
	db, err := gorm.Open(postgres.Open(dsn), &gorm.Config{})
	if err != nil {
		t.Fatalf("open postgres: %v", err)
	}
	sqlDB, err := db.DB()
	if err != nil {
		t.Fatalf("sql db: %v", err)
	}
	t.Cleanup(func() { _ = sqlDB.Close() })
	if err := db.Exec(`DROP SCHEMA IF EXISTS fleet CASCADE`).Error; err != nil {
		t.Fatalf("drop schema: %v", err)
	}
	if err := db.Exec(`CREATE SCHEMA fleet`).Error; err != nil {
		t.Fatalf("create schema: %v", err)
	}
	for _, migrate := range []func(*gorm.DB) error{
		vehicle.Migration, mileage.Migration, maintenancerecord.Migration, Migration,
	} {
		if err := migrate(db); err != nil {
			t.Fatalf("migrate: %v", err)
		}
	}
	return db
}

// gate is a completion emitter that holds its first caller until opened. The
// emitter runs after the advance, so the held transaction owns the schedule's
// row lock.
type gate struct {
	calls   atomic.Int32
	entered chan struct{}
	release chan struct{}
	open    func()
}

func newGate() *gate {
	g := &gate{entered: make(chan struct{}), release: make(chan struct{})}
	g.open = sync.OnceFunc(func() { close(g.release) })
	return g
}

func (g *gate) emit(_ *gorm.DB, _, _, _, _, _, _, _ string) error {
	if g.calls.Add(1) == 1 {
		close(g.entered)
		<-g.release
	}
	return nil
}

// waitForBlockedLock returns once some transaction is waiting on a lock.
func waitForBlockedLock(t *testing.T, db *gorm.DB) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for time.Now().Before(deadline) {
		var n int64
		if err := db.Raw(`SELECT count(*) FROM pg_locks WHERE NOT granted`).Scan(&n).Error; err != nil {
			t.Fatalf("read pg_locks: %v", err)
		}
		if n > 0 {
			return
		}
		time.Sleep(10 * time.Millisecond)
	}
	t.Fatal("no transaction blocked on a lock within 5s")
}

type raceFixture struct {
	db        *gorm.DB
	gate      *gate
	deps      CompletionDeps
	fleetID   string
	userID    string
	vehicleID string
	category  string
}

func newRaceFixture(t *testing.T) raceFixture {
	t.Helper()
	f := raceFixture{
		db:       newPostgresTestDB(t),
		gate:     newGate(),
		fleetID:  uuid.NewString(),
		userID:   uuid.NewString(),
		category: uuid.NewString(),
	}
	v, err := vehicle.NewBuilder().SetFleetID(f.fleetID).SetMake("Honda").SetModel("Civic").
		SetYear(2020).SetCurrentMileage(seededOdometer).Build()
	if err != nil {
		t.Fatalf("build vehicle: %v", err)
	}
	if _, err := vehicle.NewAdministrator(f.db).Insert(v); err != nil {
		t.Fatalf("insert vehicle: %v", err)
	}
	f.vehicleID = v.ID()
	ledger := mileage.NewAdministrator(f.db)
	f.deps = NewCompletionDeps(f.db, maintenancerecord.NewAdministrator(f.db, ledger), NewAdministrator(f.db), ledger).
		WithEmitter(f.gate.emit)
	return f
}

func (f raceFixture) insert(t *testing.T, b *Builder) Model {
	t.Helper()
	m, err := b.SetVehicleID(f.vehicleID).SetCategoryID(f.category).
		SetRecurrenceType("mileage").SetCurrentMileage(seededOdometer).Build()
	if err != nil {
		t.Fatalf("build schedule: %v", err)
	}
	created, err := NewAdministrator(f.db).Insert(m)
	if err != nil {
		t.Fatalf("insert schedule: %v", err)
	}
	return created
}

func (f raceFixture) oneTime(t *testing.T) Model {
	t.Helper()
	return f.insert(t, NewBuilder().SetOneTime(true).SetDuePoint(time.Time{}, 95000))
}

// logService logs a service on date at miles that advances the schedule.
func (f raceFixture) logService(scheduleID string, date time.Time, miles int) func() error {
	return func() error {
		m, err := maintenancerecord.NewBuilder().SetVehicleID(f.vehicleID).SetCategoryID(f.category).
			SetPerformedAt(date).SetMileage(miles).SetCreatedByUserID(f.userID).Build()
		if err != nil {
			return err
		}
		log := discardLogger()
		proc := maintenancerecord.NewProcessor(log, maintenancerecord.NewProvider(f.db),
			maintenancerecord.NewAdministrator(f.db, mileage.NewAdministrator(f.db)))
		_, err = proc.CreateAndAdvance(m, f.deps, maintenancerecord.AdvanceInput{
			ServiceDate: date,
			ScheduleIDs: []string{scheduleID},
			FleetID:     f.fleetID,
			ActorUserID: f.userID,
		})
		return err
	}
}

// race runs first until it holds the schedule lock, starts second, lets first
// commit once second is blocked behind it, and returns both results.
func (f raceFixture) race(t *testing.T, first, second func() error) (firstErr, secondErr error) {
	t.Helper()
	var wg sync.WaitGroup
	// A failure below must not leave a transaction open: the next test's DROP
	// SCHEMA would hang on it.
	t.Cleanup(func() {
		f.gate.open()
		wg.Wait()
	})
	run := func(op func() error) <-chan error {
		done := make(chan error, 1)
		wg.Add(1)
		go func() {
			defer wg.Done()
			done <- op()
		}()
		return done
	}

	firstDone := run(first)
	select {
	case <-f.gate.entered:
	case err := <-firstDone:
		t.Fatalf("first operation returned before reaching the emitter: %v", err)
	case <-time.After(5 * time.Second):
		t.Fatal("first operation did not reach the emitter within 5s")
	}
	secondDone := run(second)
	waitForBlockedLock(t, f.db)
	f.gate.open()
	return <-firstDone, <-secondDone
}

// assertOneCompletion checks that only the first operation's record, mileage
// row, and event survived.
func (f raceFixture) assertOneCompletion(t *testing.T) {
	t.Helper()
	if n := countRows(t, f.db, "fleet.maintenance_records", "vehicle_id = ?", f.vehicleID); n != 1 {
		t.Errorf("maintenance records = %d, want 1", n)
	}
	if n := countRows(t, f.db, "fleet.mileage_records", "vehicle_id = ?", f.vehicleID); n != 1 {
		t.Errorf("mileage records = %d, want 1", n)
	}
	if n := f.gate.calls.Load(); n != 1 {
		t.Errorf("completion events = %d, want 1", n)
	}
}

func discardLogger() *logrus.Logger {
	log := logrus.New()
	log.SetOutput(io.Discard)
	return log
}

func day(month time.Month, d int) time.Time {
	return time.Date(2026, month, d, 0, 0, 0, 0, time.UTC)
}

func TestPostgres_oneTimeCompletesOnce(t *testing.T) {
	f := newRaceFixture(t)
	s := f.oneTime(t)

	firstErr, secondErr := f.race(t,
		f.logService(s.ID(), day(time.October, 1), 62000),
		f.logService(s.ID(), day(time.October, 1), 62000))

	if firstErr != nil {
		t.Fatalf("first log: %v", firstErr)
	}
	if !errors.Is(secondErr, server.ErrValidation) {
		t.Errorf("second log = %v, want server.ErrValidation", secondErr)
	}
	f.assertOneCompletion(t)
}

func TestPostgres_repeatingNeverMovesBack(t *testing.T) {
	f := newRaceFixture(t)
	// Against this starting point both services are eligible; only the first
	// one's completion rules the second out.
	s := f.insert(t, NewBuilder().SetIntervalMiles(5000).
		SetLastCompletedDate(day(time.April, 1)).SetLastCompletedMileage(60000))

	firstErr, secondErr := f.race(t,
		f.logService(s.ID(), day(time.October, 1), 62000),
		f.logService(s.ID(), day(time.September, 1), 61000))

	if firstErr != nil {
		t.Fatalf("first log: %v", firstErr)
	}
	if !errors.Is(secondErr, server.ErrValidation) {
		t.Errorf("second log = %v, want server.ErrValidation", secondErr)
	}
	after := readSchedule(t, f.db, s.ID())
	if after.LastCompletedMileage() != 62000 || !after.LastCompletedDate().Equal(day(time.October, 1)) {
		t.Errorf("last completed = %v / %d, want 2026-10-01 / 62000",
			after.LastCompletedDate(), after.LastCompletedMileage())
	}
	f.assertOneCompletion(t)
}

func TestPostgres_logThenComplete(t *testing.T) {
	f := newRaceFixture(t)
	s := f.oneTime(t)

	firstErr, secondErr := f.race(t,
		f.logService(s.ID(), day(time.October, 1), 62000),
		func() error {
			_, err := f.deps.CompleteInTransaction(discardLogger(), CompletionInput{
				ScheduleID:    s.ID(),
				VehicleID:     f.vehicleID,
				CategoryID:    f.category,
				FleetID:       f.fleetID,
				ActorUserID:   f.userID,
				Date:          day(time.October, 2),
				LatestMileage: 62100,
			})
			return err
		})

	if firstErr != nil {
		t.Fatalf("log: %v", firstErr)
	}
	if !errors.Is(secondErr, server.ErrValidation) {
		t.Errorf("complete = %v, want server.ErrValidation", secondErr)
	}
	f.assertOneCompletion(t)
}

func TestPostgres_patchKeepsCompletion(t *testing.T) {
	f := newRaceFixture(t)
	s := f.oneTime(t)
	proc := NewProcessor(discardLogger(), NewProvider(f.db), NewAdministrator(f.db))

	firstErr, secondErr := f.race(t,
		f.logService(s.ID(), day(time.October, 1), 62000),
		func() error {
			_, err := proc.Update(s.ID(), seededOdometer, func(m Model) Model {
				return m.WithDuePoint(time.Time{}, 99000)
			})
			return err
		})

	if firstErr != nil {
		t.Fatalf("log: %v", firstErr)
	}
	if secondErr != nil {
		t.Fatalf("update: %v", secondErr)
	}
	after := readSchedule(t, f.db, s.ID())
	if after.Active() {
		t.Error("the update reactivated a completed one-time schedule")
	}
	if after.LastCompletedMileage() != 62000 || !after.LastCompletedDate().Equal(day(time.October, 1)) {
		t.Errorf("last completed = %v / %d, want 2026-10-01 / 62000",
			after.LastCompletedDate(), after.LastCompletedMileage())
	}
	if after.DueMileage() != 99000 {
		t.Errorf("due_mileage = %d, want 99000", after.DueMileage())
	}
}
