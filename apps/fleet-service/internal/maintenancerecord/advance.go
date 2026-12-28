package maintenancerecord

import (
	"slices"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"

	"github.com/jtumidanski/myfleet/packages/shared-go/server"
)

// ScheduleAdvancer advances maintenance schedules inside a record's create
// transaction. Satisfied by maintenanceschedule.CompletionDeps.
type ScheduleAdvancer interface {
	AdvanceForRecordTx(tx *gorm.DB, in AdvanceInput) error
}

// AdvanceInput is a newly logged record and the schedules it is to advance.
type AdvanceInput struct {
	Record      Model
	ServiceDate time.Time // UTC midnight of the service's calendar day
	ScheduleIDs []string  // canonical, unique, sorted
	FleetID     string
	ActorUserID string
	TraceID     string
}

// parseScheduleIDs returns the requested schedule ids canonical, unique, and
// sorted, or nil for none. The sort gives concurrent requests one lock order. A
// malformed id is server.ErrValidation here because Postgres would otherwise
// reject it as a server error.
func parseScheduleIDs(raw []string) ([]string, error) {
	if len(raw) == 0 {
		return nil, nil
	}
	ids := make([]string, 0, len(raw))
	for _, s := range raw {
		id, err := uuid.Parse(s)
		if err != nil {
			return nil, server.ErrValidation
		}
		ids = append(ids, id.String())
	}
	slices.Sort(ids)
	return slices.Compact(ids), nil
}
