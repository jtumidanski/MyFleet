package maintenanceschedule

import "time"

// ServicePoint is when a logged service happened and what the odometer read.
type ServicePoint struct {
	Date    time.Time // UTC midnight
	Mileage int       // 0 means not recorded
}

// Ineligible says why a service may not advance a schedule. It is for tests and
// logs; the API does not reveal it.
type Ineligible string

const (
	Eligible            Ineligible = ""
	NeedsMileage        Ineligible = "needsMileage"
	BeforeLastCompleted Ineligible = "beforeLastCompleted"
	MovesDueEarlier     Ineligible = "movesDueEarlier"
)

// CheckAdvance decides whether the service at p may advance s. It judges the
// recurrence only: whether the row is active and belongs to the vehicle and
// category is the caller's to check.
//
// A one-time schedule has no next cycle, so its due point cannot move earlier.
func CheckAdvance(s Schedule, p ServicePoint) Ineligible {
	tracksMileage := s.RecurrenceType == "mileage" || s.RecurrenceType == "hybrid"
	if tracksMileage && p.Mileage <= 0 {
		return NeedsMileage
	}
	// Days, not instants: a stored completion may carry a time of day.
	if !s.LastCompletedDate.IsZero() && utcDay(p.Date).Before(utcDay(s.LastCompletedDate)) {
		return BeforeLastCompleted
	}
	if !s.OneTime {
		// NextDue leaves an untracked axis at zero on both sides, so comparing
		// both axes only ever judges the tracked ones.
		currentDate, currentMiles := NextDue(s)
		nextDate, nextMiles := NextDue(advancedTo(s, p))
		if utcDay(nextDate).Before(utcDay(currentDate)) || nextMiles < currentMiles {
			return MovesDueEarlier
		}
	}
	return Eligible
}

// advancedTo returns s as it stands once completed at p: the completion point
// replaces the last one and the first-due anchor is cleared.
func advancedTo(s Schedule, p ServicePoint) Schedule {
	s.LastCompletedDate = p.Date
	s.LastCompletedMileage = p.Mileage
	s.DueDate = time.Time{}
	s.DueMileage = 0
	return s
}

// utcDay truncates t to midnight of its UTC calendar day.
func utcDay(t time.Time) time.Time {
	y, m, d := t.UTC().Date()
	return time.Date(y, m, d, 0, 0, 0, 0, time.UTC)
}
