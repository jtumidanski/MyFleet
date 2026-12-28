package maintenancerecord

import (
	"errors"
	"time"

	"github.com/google/uuid"
	"gorm.io/gorm"
	"gorm.io/gorm/clause"

	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/mileage"
	"github.com/jtumidanski/myfleet/packages/shared-go/server"
)

// Administrator is the write interface for maintenance record data access.
// All mutations (insert, update, soft-delete) go here.
type Administrator interface {
	// Insert writes the record and, when entry is non-nil, appends it to the
	// mileage ledger in the same transaction. A non-nil then runs last, inside
	// that transaction; its error rolls the whole insert back.
	Insert(m Model, entry *mileage.Model, then func(tx *gorm.DB, created Model) error) (Model, error)
	// Update writes the editable fields and, when entry is non-nil, appends it
	// to the mileage ledger in the same transaction.
	Update(m Model, entry *mileage.Model) (Model, error)
	// SoftDelete stamps the record deleted and retracts every mileage-ledger
	// row it sourced (for vehicleID) in the same transaction.
	SoftDelete(id, vehicleID string) error
	// InsertTx inserts a record (and its document rows) using the supplied
	// transaction handle, so cross-domain orchestrations (completion flow,
	// design §10.3) can wrap it in a single db.Transaction. It deliberately
	// does NOT append mileage: the completion flow appends its own entry.
	InsertTx(tx *gorm.DB, m Model) (Model, error)
	// AttachDocument adds one media reference to an existing record and
	// returns the re-read model. Deliberately NOT folded into Update: the
	// column allow-list in Update is the mechanism that keeps PATCH from
	// touching documents, and threading documents through it would put that
	// guarantee at the mercy of a future edit to the map (design D-1).
	AttachDocument(recordID, mediaID string) (Model, error)
	// DetachDocument soft-deletes one media reference from a record.
	DetachDocument(recordID, mediaID string) error
}

// MileageLedger is the mileage ledger surface the maintenance record domain
// depends on. Satisfied by mileage.Administrator.
type MileageLedger interface {
	AppendTx(tx *gorm.DB, m mileage.Model) (mileage.Model, error)
	RetractTx(tx *gorm.DB, vehicleID, source, sourceRefID string) error
}

type dbAdministrator struct {
	db     *gorm.DB
	ledger MileageLedger
}

// NewAdministrator returns an Administrator backed by the given database.
func NewAdministrator(db *gorm.DB, ledger MileageLedger) Administrator {
	return &dbAdministrator{db: db, ledger: ledger}
}

func (a *dbAdministrator) Insert(m Model, entry *mileage.Model, then func(tx *gorm.DB, created Model) error) (Model, error) {
	var out Model
	err := a.db.Transaction(func(tx *gorm.DB) error {
		var err error
		out, err = a.InsertTx(tx, m)
		if err != nil {
			return err
		}
		if entry != nil {
			if _, err := a.ledger.AppendTx(tx, *entry); err != nil {
				return err
			}
		}
		if then != nil {
			return then(tx, out)
		}
		return nil
	})
	if err != nil {
		return Model{}, err
	}
	return out, nil
}

func (a *dbAdministrator) InsertTx(tx *gorm.DB, m Model) (Model, error) {
	e := m.ToEntity()
	if err := tx.Create(&e).Error; err != nil {
		return Model{}, err
	}
	docs := make([]DocumentEntity, 0, len(m.DocumentMediaIDs()))
	for _, mediaID := range m.DocumentMediaIDs() {
		d := DocumentEntity{ID: uuid.NewString(), MaintenanceRecordID: e.ID, MediaID: mediaID}
		if err := tx.Create(&d).Error; err != nil {
			return Model{}, err
		}
		docs = append(docs, d)
	}
	return Make(e, docs), nil
}

func (a *dbAdministrator) Update(m Model, entry *mileage.Model) (Model, error) {
	var out Model
	err := a.db.Transaction(func(tx *gorm.DB) error {
		var err error
		out, err = a.updateTx(tx, m)
		if err != nil {
			return err
		}
		if entry != nil {
			if _, err := a.ledger.AppendTx(tx, *entry); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return Model{}, err
	}
	return out, nil
}

func (a *dbAdministrator) updateTx(tx *gorm.DB, m Model) (Model, error) {
	e := m.ToEntity()
	if err := tx.Model(&Entity{}).Where("id = ? AND deleted_at IS NULL", e.ID).
		Updates(map[string]any{
			// This map is an explicit allow-list, so a field missing from it is
			// silently dropped — and because the return below is built from the
			// in-memory entity rather than a re-read, the response still showed
			// the new value. That is what made an edited category look saved
			// until the next fetch.
			"category_id":  e.CategoryID,
			"performed_at": e.PerformedAt,
			"mileage":      e.Mileage,
			"cost":         e.Cost,
			"vendor":       e.Vendor,
			"notes":        e.Notes,
			"description":  e.Description,
		}).Error; err != nil {
		return Model{}, err
	}
	// Re-read rather than returning Make(e, docs) from the entity we just built.
	// Two reasons, both bugs that were live before this:
	//   1. ToEntity carries no CreatedAt, so the echoed model had a zero time
	//      and every PATCH response advertised "createdAt":"0001-01-01T00:00:00Z".
	//   2. The Updates map above is an allow-list. A column missing from it is
	//      silently not written, and echoing the in-memory entity made the
	//      response agree with the caller anyway — which is exactly how an
	//      edited category looked saved until the next fetch. Returning stored
	//      state means the response can no longer disagree with the row.
	var stored Entity
	if err := tx.Where("id = ? AND deleted_at IS NULL", e.ID).First(&stored).Error; err != nil {
		return Model{}, err
	}
	var docs []DocumentEntity
	if err := tx.Where("maintenance_record_id = ? AND deleted_at IS NULL", e.ID).Find(&docs).Error; err != nil {
		return Model{}, err
	}
	return Make(stored, docs), nil
}

// SoftDelete stamps deleted_at on the maintenance record and retracts every
// mileage-ledger row the record sourced, in one transaction.
func (a *dbAdministrator) SoftDelete(id, vehicleID string) error {
	return a.db.Transaction(func(tx *gorm.DB) error {
		res := tx.Model(&Entity{}).
			Where("id = ? AND deleted_at IS NULL", id).
			Update("deleted_at", time.Now().UTC())
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return ErrNotFound
		}
		return a.ledger.RetractTx(tx, vehicleID, mileage.SourceMaintenance, id)
	})
}

// AttachDocument attaches one media reference to a record, enforcing the
// per-record cap and idempotency inside a single transaction.
//
// The parent row is locked FOR UPDATE, and that is load-bearing, not
// decoration. Read-then-insert inside a transaction is NOT sufficient at
// Postgres's default READ COMMITTED isolation: two concurrent attaches to a
// record holding nine documents each count nine, neither sees the other's
// uncommitted insert, and the record ends with eleven. A transaction is not a
// lock. Locking the record serializes attaches to it, so the second
// transaction blocks until the first commits, then counts ten and gets its
// validation error. Locking the record (not the document table) also cleanly
// excludes a concurrent soft-delete of the record itself.
//
// The lock is dialect-guarded because this package's tests run on sqlite,
// which rejects FOR UPDATE as a syntax error. Skipping it there is safe:
// sqlite serializes writers at the database level, so the correctness the lock
// buys exists for free. Branching on the dialect for a gap like this is the
// same thing mediavariant.ApplyPartialIndexes already does.
//
// The post-lock Count is also only correct because Postgres defaults to READ
// COMMITTED: a fresh statement inside an already-open transaction takes a new
// snapshot and so observes the other transaction's commit once it releases the
// lock. Under REPEATABLE READ the Count would instead read the snapshot taken
// at this transaction's start, miss that commit, and reopen the eleven-
// attachment gap this lock exists to close. Latent, not live, as long as
// nothing changes the connection's isolation level.
func (a *dbAdministrator) AttachDocument(recordID, mediaID string) (Model, error) {
	var out Model
	err := a.db.Transaction(func(tx *gorm.DB) error {
		q := tx.Where("id = ? AND deleted_at IS NULL", recordID)
		if tx.Name() != "sqlite" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE"})
		}
		var locked Entity
		if err := q.First(&locked).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrNotFound
			}
			return err
		}

		// Idempotency BEFORE the cap check, deliberately: re-attaching an id a
		// full record already holds must succeed, or a retry of an attach that
		// actually landed would be punished with a 422.
		var already int64
		if err := tx.Model(&DocumentEntity{}).
			Where("maintenance_record_id = ? AND media_id = ? AND deleted_at IS NULL", recordID, mediaID).
			Count(&already).Error; err != nil {
			return err
		}
		if already == 0 {
			var live int64
			if err := tx.Model(&DocumentEntity{}).
				Where("maintenance_record_id = ? AND deleted_at IS NULL", recordID).
				Count(&live).Error; err != nil {
				return err
			}
			if live >= MaxDocuments {
				return server.ErrValidation
			}
			d := DocumentEntity{ID: uuid.NewString(), MaintenanceRecordID: recordID, MediaID: mediaID}
			if err := tx.Create(&d).Error; err != nil {
				return err
			}
		}

		// Re-read, for the same reason Update does: a model built from the
		// in-memory entity is how a response comes to disagree with the row.
		var stored Entity
		if err := tx.Where("id = ? AND deleted_at IS NULL", recordID).First(&stored).Error; err != nil {
			return err
		}
		var docs []DocumentEntity
		if err := tx.Where("maintenance_record_id = ? AND deleted_at IS NULL", recordID).
			Find(&docs).Error; err != nil {
			return err
		}
		out = Make(stored, docs)
		return nil
	})
	if err != nil {
		return Model{}, err
	}
	return out, nil
}

// DetachDocument stamps deleted_at on one live document row.
//
// Soft, not hard: every other delete in fleet-service is soft, and
// admin/visibility_document_test already asserts that a stamped row is
// invisible on both the detail and the list path.
//
// Wrapped in a transaction that takes the same dialect-guarded FOR UPDATE
// lock on the parent record as AttachDocument, and for the same reason:
// without it, a concurrent attach and detach of the same media id can
// interleave so that the attach's idempotency count sees the row live, skips
// the insert, re-reads before the detach commits, and returns 201 with the id
// present while the committed state already has it detached — a response
// disagreeing with the stored row, the exact failure Update was rewritten to
// eliminate. Locking the record serializes the two against each other.
//
// RowsAffected == 0 still covers "never attached" and "already detached" with
// the same answer, which is also what keeps the response from confirming that
// a media id exists elsewhere.
//
// Locking the parent means this now reads it, unlike before, so a detach
// against a missing or soft-deleted parent must be translated to ErrNotFound
// explicitly (previously that check lived only in the resource layer's
// GetByID) — observable behavior is unchanged, but it is no longer free.
func (a *dbAdministrator) DetachDocument(recordID, mediaID string) error {
	return a.db.Transaction(func(tx *gorm.DB) error {
		q := tx.Where("id = ? AND deleted_at IS NULL", recordID)
		if tx.Name() != "sqlite" {
			q = q.Clauses(clause.Locking{Strength: "UPDATE"})
		}
		var locked Entity
		if err := q.First(&locked).Error; err != nil {
			if errors.Is(err, gorm.ErrRecordNotFound) {
				return ErrNotFound
			}
			return err
		}

		res := tx.Model(&DocumentEntity{}).
			Where("maintenance_record_id = ? AND media_id = ? AND deleted_at IS NULL", recordID, mediaID).
			Update("deleted_at", time.Now().UTC())
		if res.Error != nil {
			return res.Error
		}
		if res.RowsAffected == 0 {
			return ErrNotFound
		}
		return nil
	})
}
