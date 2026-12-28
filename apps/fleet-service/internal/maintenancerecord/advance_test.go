package maintenancerecord

import (
	"encoding/json"
	"errors"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"testing"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/sirupsen/logrus"
	"gorm.io/gorm"

	"github.com/jtumidanski/myfleet/packages/shared-go/server"

	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/mileage"
)

const (
	scheduleA = "0a1b2c3d-0000-4000-8000-00000000000a"
	scheduleB = "0a1b2c3d-0000-4000-8000-00000000000b"
)

// spyAdvancer records what the create path hands to the schedule side.
type spyAdvancer struct{ calls []AdvanceInput }

func (s *spyAdvancer) AdvanceForRecordTx(_ *gorm.DB, in AdvanceInput) error {
	s.calls = append(s.calls, in)
	return nil
}

func newAdvanceRouter(t *testing.T, advancer ScheduleAdvancer) (chi.Router, *gorm.DB) {
	t.Helper()
	db := newTestDB(t)
	log := logrus.New()
	log.SetOutput(io.Discard)

	r := chi.NewRouter()
	r.Group(InitializeRoutes(log, db, stubVehicles{map[string]string{"v1": "f1"}}, stubCategories{}, nil, mileage.NewAdministrator(db), advancer))
	return r, db
}

// postLinked logs a record on v1; extra is spliced into the attributes.
func postLinked(r chi.Router, performedAt, extra, role string) *httptest.ResponseRecorder {
	return serveAs(r, http.MethodPost, "/vehicles/v1/maintenance-records",
		`{"data":{"type":"maintenanceRecords","attributes":{"categoryId":"c1","performedAt":"`+
			performedAt+`"`+extra+`}}}`, identity(role, "f1"))
}

func decodeCreated(t *testing.T, rec *httptest.ResponseRecorder) (id, performedAt string) {
	t.Helper()
	var doc struct {
		Data struct {
			ID         string `json:"id"`
			Attributes struct {
				PerformedAt string `json:"performedAt"`
			} `json:"attributes"`
		} `json:"data"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &doc); err != nil {
		t.Fatalf("decode: %v", err)
	}
	return doc.Data.ID, doc.Data.Attributes.PerformedAt
}

func TestParseScheduleIDs(t *testing.T) {
	cases := []struct {
		name    string
		raw     []string
		want    []string
		wantErr error
	}{
		{name: "nil", raw: nil},
		{name: "empty", raw: []string{}},
		{name: "same id in two cases", raw: []string{"0A1B2C3D-0000-4000-8000-00000000000A", scheduleA}, want: []string{scheduleA}},
		{name: "sorted", raw: []string{scheduleB, scheduleA}, want: []string{scheduleA, scheduleB}},
		{name: "malformed", raw: []string{"nope"}, wantErr: server.ErrValidation},
		{name: "blank", raw: []string{""}, wantErr: server.ErrValidation},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			got, err := parseScheduleIDs(tc.raw)
			if !errors.Is(err, tc.wantErr) {
				t.Fatalf("err = %v, want %v", err, tc.wantErr)
			}
			if !slices.Equal(got, tc.want) || (got == nil) != (tc.want == nil) {
				t.Fatalf("got %#v, want %#v", got, tc.want)
			}
		})
	}
}

func TestCreate_withoutSchedulesNeverAdvances(t *testing.T) {
	cases := map[string]string{
		"absent": "",
		"null":   `,"completeScheduleIds":null`,
		"empty":  `,"completeScheduleIds":[]`,
	}
	for name, extra := range cases {
		t.Run(name, func(t *testing.T) {
			spy := &spyAdvancer{}
			r, _ := newAdvanceRouter(t, spy)

			rec := postLinked(r, "2026-10-26T12:00:00Z", extra, "owner")

			if rec.Code != http.StatusCreated {
				t.Fatalf("status = %d, want 201", rec.Code)
			}
			if len(spy.calls) != 0 {
				t.Fatalf("advancer called %d times, want 0", len(spy.calls))
			}
		})
	}
}

func TestCreate_passesTheServiceDayFromItsOffset(t *testing.T) {
	spy := &spyAdvancer{}
	r, _ := newAdvanceRouter(t, spy)

	rec := postLinked(r, "2026-10-26T21:00:00-04:00", `,"completeScheduleIds":["`+scheduleA+`"]`, "owner")

	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201", rec.Code)
	}
	if len(spy.calls) != 1 {
		t.Fatalf("advancer called %d times, want 1", len(spy.calls))
	}
	if want := time.Date(2026, 10, 26, 0, 0, 0, 0, time.UTC); spy.calls[0].ServiceDate != want {
		t.Errorf("ServiceDate = %v, want %v", spy.calls[0].ServiceDate, want)
	}
	if _, performedAt := decodeCreated(t, rec); performedAt != "2026-10-27T01:00:00Z" {
		t.Errorf("performedAt = %q, want 2026-10-27T01:00:00Z", performedAt)
	}
}

func TestCreate_passesActorAndFleet(t *testing.T) {
	spy := &spyAdvancer{}
	r, _ := newAdvanceRouter(t, spy)

	rec := postLinked(r, "2026-10-26T12:00:00Z", `,"completeScheduleIds":["`+scheduleA+`"]`, "owner")

	if rec.Code != http.StatusCreated {
		t.Fatalf("status = %d, want 201", rec.Code)
	}
	if len(spy.calls) != 1 {
		t.Fatalf("advancer called %d times, want 1", len(spy.calls))
	}
	got := spy.calls[0]
	id, _ := decodeCreated(t, rec)
	if got.FleetID != "f1" || got.ActorUserID != "u1" || got.Record.ID() != id {
		t.Errorf("FleetID=%q ActorUserID=%q Record.ID=%q, want f1/u1/%q", got.FleetID, got.ActorUserID, got.Record.ID(), id)
	}
	if !slices.Equal(got.ScheduleIDs, []string{scheduleA}) {
		t.Errorf("ScheduleIDs = %v", got.ScheduleIDs)
	}
}

func TestCreate_withoutAnAdvancerFails(t *testing.T) {
	r, db := newAdvanceRouter(t, nil)

	rec := postLinked(r, "2026-10-26T12:00:00Z", `,"completeScheduleIds":["`+scheduleA+`"]`, "owner")

	if rec.Code != http.StatusInternalServerError {
		t.Fatalf("status = %d, want 500", rec.Code)
	}
	var n int64
	if err := db.Model(&Entity{}).Count(&n).Error; err != nil {
		t.Fatalf("count: %v", err)
	}
	if n != 0 {
		t.Fatalf("wrote %d records, want 0", n)
	}
}

func TestCreate_viewerCannotAdvance(t *testing.T) {
	spy := &spyAdvancer{}
	r, _ := newAdvanceRouter(t, spy)

	rec := postLinked(r, "2026-10-26T12:00:00Z", `,"completeScheduleIds":["`+scheduleA+`"]`, "viewer")

	if rec.Code != http.StatusForbidden {
		t.Fatalf("status = %d, want 403", rec.Code)
	}
	if len(spy.calls) != 0 {
		t.Fatalf("advancer called %d times, want 0", len(spy.calls))
	}
}
