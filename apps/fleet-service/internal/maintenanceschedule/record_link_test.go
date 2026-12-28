package maintenanceschedule

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/sirupsen/logrus"
	"gorm.io/gorm"

	"github.com/jtumidanski/myfleet/packages/shared-go/auth"

	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/maintenancerecord"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/mileage"
)

// testEvent is one activity append or outbox enqueue. It is written on the tx
// the double receives, so a rollback removes it along with everything else.
type testEvent struct {
	Kind       string
	ScheduleID string
	RecordID   string
}

const testEvents = "fleet.test_events"

type linkFixture struct {
	db        *gorm.DB
	router    chi.Router
	vehicleID string
}

// newLinkFixture serves the real maintenance record routes over real
// CompletionDeps, with the vehicle at the given odometer. A non-nil emitErr
// makes the outbox enqueue fail after writing its row.
func newLinkFixture(t *testing.T, miles int, emitErr error) linkFixture {
	t.Helper()
	db := newCompletionDB(t)
	if err := db.Exec(`CREATE TABLE fleet.test_events (kind TEXT, schedule_id TEXT, record_id TEXT)`).Error; err != nil {
		t.Fatalf("ddl: %v", err)
	}
	vehicleID := seedVehicle(t, db, miles)
	log := logrus.New()
	log.SetOutput(io.Discard)

	ledger := mileage.NewAdministrator(db)
	deps := NewCompletionDeps(db, maintenancerecord.NewAdministrator(db, ledger), NewAdministrator(db), ledger).
		WithActivityRecorder(func(tx *gorm.DB, _, _, _ string, _ *string, payload map[string]any) error {
			scheduleID, _ := payload["schedule_id"].(string)
			recordID, _ := payload["maintenance_record_id"].(string)
			return tx.Table(testEvents).Create(&testEvent{Kind: "activity", ScheduleID: scheduleID, RecordID: recordID}).Error
		}).
		WithEmitter(func(tx *gorm.DB, _, _, _, scheduleID, _, recordID, _ string) error {
			if err := tx.Table(testEvents).Create(&testEvent{Kind: "outbox", ScheduleID: scheduleID, RecordID: recordID}).Error; err != nil {
				return err
			}
			return emitErr
		})

	r := chi.NewRouter()
	r.Group(maintenancerecord.InitializeRoutes(log, db, stubVehicleAccessor{fleetID: "f1"}, nil, nil, ledger, deps))
	return linkFixture{db: db, router: r, vehicleID: vehicleID}
}

// schedule inserts a mileage schedule for the fixture's vehicle every
// interval miles, last completed at last.
func (f linkFixture) schedule(t *testing.T, categoryID string, interval, last int, opts ...func(*Builder)) Model {
	t.Helper()
	b := NewBuilder().SetVehicleID(f.vehicleID).SetCategoryID(categoryID).
		SetRecurrenceType("mileage").SetIntervalMiles(interval).
		SetLastCompletedDate(time.Date(2026, 4, 1, 0, 0, 0, 0, time.UTC)).
		SetLastCompletedMileage(last).SetCurrentMileage(last)
	for _, opt := range opts {
		opt(b)
	}
	m, err := b.Build()
	if err != nil {
		t.Fatalf("build schedule: %v", err)
	}
	created, err := NewAdministrator(f.db).Insert(m)
	if err != nil {
		t.Fatalf("insert schedule: %v", err)
	}
	return created
}

func (f linkFixture) log(t *testing.T, attrs map[string]any) *httptest.ResponseRecorder {
	t.Helper()
	body, err := json.Marshal(map[string]any{"data": map[string]any{"type": "maintenanceRecords", "attributes": attrs}})
	if err != nil {
		t.Fatalf("marshal: %v", err)
	}
	req := httptest.NewRequest(http.MethodPost, "/vehicles/"+f.vehicleID+"/maintenance-records", strings.NewReader(string(body)))
	req = req.WithContext(auth.WithIdentity(req.Context(), scheduleIdentity("owner", "f1")))
	rec := httptest.NewRecorder()
	f.router.ServeHTTP(rec, req)
	return rec
}

func logAttrs(categoryID string, miles int, scheduleIDs ...string) map[string]any {
	return map[string]any{
		"categoryId":          categoryID,
		"performedAt":         "2026-10-26T12:00:00Z",
		"mileage":             miles,
		"completeScheduleIds": scheduleIDs,
	}
}

func (f linkFixture) events(t *testing.T) []testEvent {
	t.Helper()
	var out []testEvent
	if err := f.db.Table(testEvents).Order("schedule_id, kind").Find(&out).Error; err != nil {
		t.Fatalf("read events: %v", err)
	}
	return out
}

func (f linkFixture) odometer(t *testing.T) int {
	t.Helper()
	var n int
	if err := f.db.Table("fleet.vehicles").Select("current_mileage").Where("id = ?", f.vehicleID).Scan(&n).Error; err != nil {
		t.Fatalf("read current_mileage: %v", err)
	}
	return n
}

func (f linkFixture) assertCounts(t *testing.T, records, documents, mileageRows int64) {
	t.Helper()
	for table, want := range map[string]int64{
		"fleet.maintenance_records":          records,
		"fleet.maintenance_record_documents": documents,
		"fleet.mileage_records":              mileageRows,
	} {
		if got := countRows(t, f.db, table, "1 = 1"); got != want {
			t.Errorf("%s has %d rows, want %d", table, got, want)
		}
	}
}

func createdRecordID(t *testing.T, rec *httptest.ResponseRecorder) string {
	t.Helper()
	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201: %s", rec.Code, rec.Body.String())
	}
	var doc struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("decode: %v", err)
	}
	return doc.Data.ID
}

func eventsFor(recordID string, scheduleIDs ...string) []testEvent {
	var out []testEvent
	for _, id := range scheduleIDs {
		out = append(out,
			testEvent{Kind: "activity", ScheduleID: id, RecordID: recordID},
			testEvent{Kind: "outbox", ScheduleID: id, RecordID: recordID})
	}
	return out
}

func TestLogRecord_advancesSchedule(t *testing.T) {
	f := newLinkFixture(t, 63000, nil)
	category := uuid.NewString()
	s := f.schedule(t, category, 5000, 63000)
	attrs := logAttrs(category, 68000, s.ID())
	attrs["description"] = "Oil and filter"
	attrs["cost"] = 89.5
	attrs["vendor"] = "Corner Garage"
	attrs["notes"] = "synthetic"
	attrs["documentMediaIds"] = []string{"media-1", "media-2"}

	recordID := createdRecordID(t, f.log(t, attrs))

	f.assertCounts(t, 1, 2, 1)
	var got maintenancerecord.Entity
	if err := f.db.First(&got, "id = ?", recordID).Error; err != nil {
		t.Fatalf("read record: %v", err)
	}
	if got.VehicleID != f.vehicleID || got.CategoryID != category || got.Description != "Oil and filter" ||
		got.Mileage != 68000 || got.Cost != 89.5 || got.Vendor != "Corner Garage" || got.Notes != "synthetic" ||
		got.CreatedByUserID != "u1" || !got.PerformedAt.Equal(time.Date(2026, 10, 26, 12, 0, 0, 0, time.UTC)) {
		t.Errorf("record = %+v", got)
	}
	after := readSchedule(t, f.db, s.ID())
	if after.NextDueMileage() != 73000 {
		t.Errorf("next_due_mileage = %d, want 73000", after.NextDueMileage())
	}
	if want := time.Date(2026, 10, 26, 0, 0, 0, 0, time.UTC); !after.LastCompletedDate().Equal(want) {
		t.Errorf("last_completed_date = %v, want %v", after.LastCompletedDate(), want)
	}
	if got, want := f.events(t), eventsFor(recordID, s.ID()); !reflect.DeepEqual(got, want) {
		t.Errorf("events = %+v, want %+v", got, want)
	}
}

func TestLogRecord_advancesTwoSchedules(t *testing.T) {
	f := newLinkFixture(t, 63000, nil)
	category := uuid.NewString()
	a := f.schedule(t, category, 5000, 63000)
	b := f.schedule(t, category, 10000, 60000)
	first, second := a.ID(), b.ID()
	if first > second {
		first, second = second, first
	}

	recordID := createdRecordID(t, f.log(t, logAttrs(category, 68000, a.ID(), b.ID())))

	f.assertCounts(t, 1, 0, 1)
	if got, want := f.events(t), eventsFor(recordID, first, second); !reflect.DeepEqual(got, want) {
		t.Errorf("events = %+v, want %+v", got, want)
	}
	if got := readSchedule(t, f.db, a.ID()).NextDueMileage(); got != 73000 {
		t.Errorf("a next_due_mileage = %d, want 73000", got)
	}
	if got := readSchedule(t, f.db, b.ID()).NextDueMileage(); got != 78000 {
		t.Errorf("b next_due_mileage = %d, want 78000", got)
	}
}

func TestLogRecord_duplicateIDsAdvanceOnce(t *testing.T) {
	f := newLinkFixture(t, 63000, nil)
	category := uuid.NewString()
	s := f.schedule(t, category, 5000, 63000)

	recordID := createdRecordID(t, f.log(t, logAttrs(category, 68000, s.ID(), strings.ToUpper(s.ID()))))

	f.assertCounts(t, 1, 0, 1)
	if got, want := f.events(t), eventsFor(recordID, s.ID()); !reflect.DeepEqual(got, want) {
		t.Errorf("events = %+v, want %+v", got, want)
	}
}

func TestLogRecord_completesOneTime(t *testing.T) {
	f := newLinkFixture(t, 63000, nil)
	category := uuid.NewString()
	s := f.schedule(t, category, 0, 0, func(b *Builder) {
		b.SetOneTime(true).SetDuePoint(time.Time{}, 70000).
			SetLastCompletedDate(time.Time{}).SetCurrentMileage(63000)
	})

	createdRecordID(t, f.log(t, logAttrs(category, 68000, s.ID())))

	after := readSchedule(t, f.db, s.ID())
	if after.Active() {
		t.Error("a completed one-time schedule must be deactivated")
	}
	if !after.DueDate().IsZero() || after.DueMileage() != 0 {
		t.Errorf("the due point must be cleared, got %v / %d", after.DueDate(), after.DueMileage())
	}
	if after.Status() != "ok" {
		t.Errorf("status = %q, want ok", after.Status())
	}
}

// Status is judged against the odometer: at 70000 the new due point of 69600 has
// already passed, and logging older service does not lower the odometer.
func TestLogRecord_statusUsesTheOdometer(t *testing.T) {
	f := newLinkFixture(t, 70000, nil)
	category := uuid.NewString()
	s := f.schedule(t, category, 5000, 60000)

	createdRecordID(t, f.log(t, logAttrs(category, 64600, s.ID())))

	after := readSchedule(t, f.db, s.ID())
	if after.NextDueMileage() != 69600 {
		t.Errorf("next_due_mileage = %d, want 69600", after.NextDueMileage())
	}
	if after.Status() != "overdue" {
		t.Errorf("status = %q, want overdue", after.Status())
	}
	if got := f.odometer(t); got != 70000 {
		t.Errorf("current_mileage = %d, want 70000", got)
	}
}

// The URL's vehicle id is covered by the AdvanceMatchingTx tests; SQLite
// compares it as text.
func TestLogRecord_uppercaseCategoryMatches(t *testing.T) {
	f := newLinkFixture(t, 63000, nil)
	category := uuid.NewString()
	s := f.schedule(t, category, 5000, 63000)

	createdRecordID(t, f.log(t, logAttrs(strings.ToUpper(category), 68000, s.ID())))

	if got := readSchedule(t, f.db, s.ID()).NextDueMileage(); got != 73000 {
		t.Errorf("next_due_mileage = %d, want 73000", got)
	}
}

// assertNothingWritten checks a failed log left no trace: no rows, no events,
// and the odometer and schedules as they were.
func (f linkFixture) assertNothingWritten(t *testing.T, odometer int, before ...Entity) {
	t.Helper()
	f.assertCounts(t, 0, 0, 0)
	if got := f.events(t); len(got) != 0 {
		t.Errorf("events = %+v, want none", got)
	}
	if got := f.odometer(t); got != odometer {
		t.Errorf("current_mileage = %d, want %d", got, odometer)
	}
	for _, want := range before {
		if got := readEntity(t, f.db, want.ID); !reflect.DeepEqual(got, want) {
			t.Errorf("schedule changed:\nbefore %+v\nafter  %+v", want, got)
		}
	}
}

func TestLogRecord_rejectionWritesNothing(t *testing.T) {
	cases := []struct {
		name string
		// arrange seeds the fixture and returns the id to send and the seeded
		// schedule's id ("" when none was seeded).
		arrange func(t *testing.T, f linkFixture, category string) (send, seeded string)
		mutate  func(attrs map[string]any)
	}{
		{name: "malformed", arrange: func(*testing.T, linkFixture, string) (string, string) { return "nope", "" }},
		{name: "unknown", arrange: func(*testing.T, linkFixture, string) (string, string) { return uuid.NewString(), "" }},
		{name: "other vehicle", arrange: func(t *testing.T, f linkFixture, category string) (string, string) {
			id := f.schedule(t, category, 5000, 63000, func(b *Builder) { b.SetVehicleID(uuid.NewString()) }).ID()
			return id, id
		}},
		{name: "other category", arrange: func(t *testing.T, f linkFixture, _ string) (string, string) {
			id := f.schedule(t, uuid.NewString(), 5000, 63000).ID()
			return id, id
		}},
		{name: "inactive", arrange: func(t *testing.T, f linkFixture, category string) (string, string) {
			id := f.schedule(t, category, 5000, 63000).ID()
			deactivate(t, f.db, id)
			return id, id
		}},
		{
			name: "no mileage",
			arrange: func(t *testing.T, f linkFixture, category string) (string, string) {
				id := f.schedule(t, category, 5000, 63000).ID()
				return id, id
			},
			mutate: func(attrs map[string]any) { delete(attrs, "mileage") },
		},
		{name: "backdated never completed", arrange: func(t *testing.T, f linkFixture, category string) (string, string) {
			id := f.schedule(t, category, 5000, 0, func(b *Builder) {
				b.SetLastCompletedDate(time.Time{}).SetDuePoint(time.Time{}, 90000).SetCurrentMileage(63000)
			}).ID()
			return id, id
		}},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			f := newLinkFixture(t, 63000, nil)
			category := uuid.NewString()
			send, seeded := tc.arrange(t, f, category)
			var before []Entity
			if seeded != "" {
				before = append(before, readEntity(t, f.db, seeded))
			}
			attrs := logAttrs(category, 68000, send)
			attrs["documentMediaIds"] = []string{"media-1"}
			if tc.mutate != nil {
				tc.mutate(attrs)
			}

			rec := f.log(t, attrs)

			if rec.Code != http.StatusUnprocessableEntity {
				t.Fatalf("status = %d, want 422", rec.Code)
			}
			f.assertNothingWritten(t, 63000, before...)
		})
	}
}

func deactivate(t *testing.T, db *gorm.DB, id string) {
	t.Helper()
	if err := db.Model(&Entity{}).Where("id = ?", id).Update("active", false).Error; err != nil {
		t.Fatalf("deactivate: %v", err)
	}
}

// Schedules advance in id order, so making the greater id ineligible means the
// other has already been advanced when the request is refused.
func TestLogRecord_secondIneligibleRollsBackFirst(t *testing.T) {
	f := newLinkFixture(t, 63000, nil)
	category := uuid.NewString()
	a := f.schedule(t, category, 5000, 63000)
	b := f.schedule(t, category, 5000, 63000)
	first, second := a.ID(), b.ID()
	if first > second {
		first, second = second, first
	}
	deactivate(t, f.db, second)
	before := []Entity{readEntity(t, f.db, first), readEntity(t, f.db, second)}

	rec := f.log(t, logAttrs(category, 68000, a.ID(), b.ID()))

	if rec.Code != http.StatusUnprocessableEntity {
		t.Fatalf("status = %d, want 422", rec.Code)
	}
	f.assertNothingWritten(t, 63000, before...)
}

func TestLogRecord_emitFailureRollsBack(t *testing.T) {
	f := newLinkFixture(t, 63000, errors.New("outbox down"))
	category := uuid.NewString()
	s := f.schedule(t, category, 5000, 63000)
	before := readEntity(t, f.db, s.ID())
	attrs := logAttrs(category, 68000, s.ID())
	attrs["documentMediaIds"] = []string{"media-1"}

	rec := f.log(t, attrs)

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	f.assertNothingWritten(t, 63000, before)
}
