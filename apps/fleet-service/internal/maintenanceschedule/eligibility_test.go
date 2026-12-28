package maintenanceschedule

import (
	"bytes"
	"encoding/json"
	"os"
	"testing"
	"time"
)

// eligibilityCase is one row of testdata/advance_eligibility.json, which the web
// tests read too. Schedule uses the API attribute names.
type eligibilityCase struct {
	Name     string `json:"name"`
	Schedule struct {
		RecurrenceType       string    `json:"recurrenceType"`
		IntervalMonths       int       `json:"intervalMonths"`
		IntervalMiles        int       `json:"intervalMiles"`
		OneTime              bool      `json:"oneTime"`
		DueDate              time.Time `json:"dueDate"`
		DueMileage           int       `json:"dueMileage"`
		LastCompletedDate    time.Time `json:"lastCompletedDate"`
		LastCompletedMileage int       `json:"lastCompletedMileage"`
	} `json:"schedule"`
	Service struct {
		Date    string `json:"date"`
		Mileage int    `json:"mileage"`
	} `json:"service"`
	Reason string `json:"reason"`
	Due    struct {
		Date    string `json:"date"`
		Mileage int    `json:"mileage"`
	} `json:"due"`
}

func TestCheckAdvance_sharedCases(t *testing.T) {
	raw, err := os.ReadFile("testdata/advance_eligibility.json")
	if err != nil {
		t.Fatalf("read cases: %v", err)
	}
	var cases []eligibilityCase
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.DisallowUnknownFields()
	if err := dec.Decode(&cases); err != nil {
		t.Fatalf("decode cases: %v", err)
	}
	if len(cases) < 17 {
		t.Fatalf("case file holds %d cases, want at least 17", len(cases))
	}

	for _, c := range cases {
		t.Run(c.Name, func(t *testing.T) {
			s := Schedule(c.Schedule)
			date, err := time.Parse(time.DateOnly, c.Service.Date)
			if err != nil {
				t.Fatalf("service date: %v", err)
			}
			p := ServicePoint{Date: date, Mileage: c.Service.Mileage}

			if got := string(CheckAdvance(s, p)); got != c.Reason {
				t.Fatalf("reason = %q want %q", got, c.Reason)
			}

			if c.Due.Date == "" && c.Due.Mileage == 0 {
				return
			}
			nd, nm := NextDue(advancedTo(s, p))
			gotDate := ""
			if !nd.IsZero() {
				gotDate = nd.UTC().Format(time.DateOnly)
			}
			if gotDate != c.Due.Date || nm != c.Due.Mileage {
				t.Fatalf("due = %q @ %d want %q @ %d", gotDate, nm, c.Due.Date, c.Due.Mileage)
			}
		})
	}
}
