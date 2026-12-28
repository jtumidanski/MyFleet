package main

import (
	"context"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/golang-jwt/jwt/v5"
	"github.com/sirupsen/logrus"
	"gorm.io/gorm"

	authmw "github.com/jtumidanski/myfleet/packages/shared-go/auth"
	"github.com/jtumidanski/myfleet/packages/shared-go/config"
	"github.com/jtumidanski/myfleet/packages/shared-go/database"
	"github.com/jtumidanski/myfleet/packages/shared-go/events"
	"github.com/jtumidanski/myfleet/packages/shared-go/health"
	"github.com/jtumidanski/myfleet/packages/shared-go/jobs"
	"github.com/jtumidanski/myfleet/packages/shared-go/server"
	"github.com/jtumidanski/myfleet/packages/shared-go/telemetry"

	dtoevents "github.com/jtumidanski/myfleet/packages/dto-go/events"

	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/activity"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/admin"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/adminclient"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/dashboard"
	fleetevents "github.com/jtumidanski/myfleet/apps/fleet-service/internal/events"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/fleet"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/fuel"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/invite"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/maintenancecategory"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/maintenancerecord"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/maintenanceschedule"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/mediaclient"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/membership"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/mileage"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/vehicle"
	"github.com/jtumidanski/myfleet/apps/fleet-service/internal/vehiclemedia"
)

func main() {
	log := telemetry.NewLogger()
	telemetry.InitTracer("fleet-service")

	db, err := database.Connect(log, database.SetMigrations(
		fleet.Migration,
		membership.Migration,
		invite.Migration,
		vehicle.Migration,
		vehiclemedia.Migration,
		mileage.Migration,
		maintenancecategory.Migration,
		maintenancerecord.Migration,
		maintenanceschedule.Migration,
		fuel.Migration,
		activity.Migration,
		events.MigrateOutbox,
		dashboard.Migration,
		admin.Migration,
	))
	if err != nil {
		log.WithError(err).Fatal("db connect")
	}

	// Seed system-defined maintenance categories (idempotent; FR-MAINT-1).
	if err := maintenancecategory.Seed(db); err != nil {
		log.WithError(err).Fatal("seed maintenance categories")
	}

	// Assign a first-due anchor to maintenance schedules created before
	// task-030 (idempotent; FR-ANCHOR-2). Without it those rows read as
	// permanently overdue and reject every PATCH.
	//
	// Under the advisory lock, like every other sweep here: replicas boot
	// together, and a replica that does not win the lock skips a scan the
	// leader is already performing. Losing the lock is not an error, so the
	// ignored `ran` flag is deliberate.
	if _, err := database.WithLeaderLock(db, "maintenance-schedule-backfill", func() error {
		return maintenanceschedule.Backfill(db)
	}); err != nil {
		log.WithError(err).Fatal("backfill maintenance schedule due points")
	}

	// Give maintenance records that predate odometer sync a mileage history
	// row and advance each vehicle's odometer to match (idempotent; a record
	// whose entry was retracted is never re-inserted).
	//
	// Under the advisory lock for the same reason as the schedule backfill;
	// the ignored `ran` flag is deliberate.
	if _, err := database.WithLeaderLock(db, "maintenance-mileage-backfill", func() error {
		return maintenancerecord.BackfillMileage(db, log)
	}); err != nil {
		log.WithError(err).Fatal("backfill maintenance mileage")
	}

	// Fleet-service validates auth-service JWT tokens via JWKS.
	// Retry up to 10 times (3 s between attempts) so fleet-service waits for
	// auth-service to be ready instead of fataling immediately.
	jwksURL := config.MustGet("JWKS_URL")
	keyfn := mustJWKSKeyfunc(log, jwksURL, 10, 3*time.Second)

	membershipAdmin := membership.NewAdministrator(db)
	membershipProc := membership.NewProcessor(log, membership.NewProvider(db))

	// Build shared processors for cross-domain injection.
	vehicleAdmin := vehicle.NewAdministrator(db)
	mileageAdmin := mileage.NewAdministrator(db)
	vehicleProc := vehicle.NewProcessor(log, vehicle.NewProvider(db), vehicleAdmin)
	vehiclemediaProc := vehiclemedia.NewProcessor(log, vehiclemedia.NewProvider(db), vehiclemedia.NewAdministrator(db))

	// Activity feed (append-only). Record is called from other domains' txns.
	activityProc := activity.NewProcessor(log, activity.NewProvider(db))

	// Outbox emit adapters (design A8). Each builds the canonical Envelope from a
	// dto-go payload and Enqueues it on the caller's tx; failures roll the tx back.
	emitVehicleCreated := func(tx *gorm.DB, fleetID, actorID, traceID, vehicleID string) error {
		return fleetevents.EmitVehicleCreated(tx, fleetID, actorID, traceID,
			dtoevents.VehicleCreatedData{VehicleID: vehicleID, FleetID: fleetID})
	}
	emitFuelLogged := func(tx *gorm.DB, fleetID, actorID, traceID, fuelLogID, vehicleID string, mileage int, totalCost float64) error {
		return fleetevents.EmitFuelLogged(tx, fleetID, actorID, traceID,
			dtoevents.FuelLoggedData{FuelLogID: fuelLogID, VehicleID: vehicleID, Mileage: mileage, TotalCost: totalCost})
	}
	emitMemberInvited := func(tx *gorm.DB, fleetID, actorID, traceID, inviteID, email, role string) error {
		return fleetevents.EmitMemberInvited(tx, fleetID, actorID, traceID,
			dtoevents.MemberInvitedData{InviteID: inviteID, Email: email, Role: role})
	}
	emitInviteCreated := func(tx *gorm.DB, fleetID, actorID, traceID, inviteID, email, role string) error {
		return fleetevents.EmitInviteCreated(tx, fleetID, actorID, traceID,
			dtoevents.InviteCreatedData{InviteID: inviteID, Email: email, Role: role})
	}
	emitMaintenanceCompleted := func(tx *gorm.DB, fleetID, actorID, traceID, scheduleID, vehicleID, recordID, categoryID string) error {
		return fleetevents.EmitMaintenanceCompleted(tx, fleetID, actorID, traceID,
			dtoevents.MaintenanceCompletedData{ScheduleID: scheduleID, VehicleID: vehicleID, MaintenanceRecord: recordID, CategoryID: categoryID})
	}
	emitScheduleOverdue := func(tx *gorm.DB, fleetID, scheduleID, vehicleID, severity, dueCycle string) error {
		// System-generated transition: no human actor / correlation id.
		return fleetevents.EmitScheduleOverdue(tx, fleetID, "system", "",
			dtoevents.ScheduleOverdueData{ScheduleID: scheduleID, VehicleID: vehicleID, Severity: severity, DueCycle: dueCycle})
	}

	// Maintenance: schedule processor (for the recompute job) + completion deps
	// (record insert + mileage append + schedule advance, run in one tx — §10.3).
	// The recompute job appends a schedule.overdue activity event + outbox event
	// on the transition edge (A8).
	scheduleProc := maintenanceschedule.NewProcessor(log, maintenanceschedule.NewProvider(db), maintenanceschedule.NewAdministrator(db)).
		WithOverdueHooks(db, activity.Record, emitScheduleOverdue)
	completionDeps := maintenanceschedule.NewCompletionDeps(db, maintenancerecord.NewAdministrator(db, mileageAdmin), maintenanceschedule.NewAdministrator(db), mileageAdmin).
		WithActivityRecorder(activity.Record).
		WithEmitter(emitMaintenanceCompleted)

	// Read-only accessors for deriving a vehicle's status, last activity, and
	// governing due detail on read (design §10.2). Schedule detail comes from the
	// schedule processor through an adapter; last activity comes from the
	// activity domain (falls back to vehicle created_at).
	vehicleStatusDeps := vehicle.StatusDeps{
		Schedules: scheduleDueAdapter{p: scheduleProc},
		Activity:  activityProc,
	}

	// Startup cleanup of rows the pre-cascade vehicle sweep already orphaned
	// (PRD §11b). Under the leader lock so only one replica runs it, and a no-op
	// on a healthy database. It matters most for /admin/stats: until it has run
	// at least once, the console reports numbers no fleet can reconcile
	// (risks.md R10). It runs on every boot, not just the first, so it stays a
	// no-op guard rather than a migration — a transient failure here (lock
	// contention, a statement timeout) must not take the whole service down, so
	// it logs and keeps booting rather than Fatal-ing, matching every other
	// sweep in this file.
	if _, err := database.WithLeaderLock(db, "admin-orphan-cleanup", func() error {
		removed, cerr := admin.DeleteOrphans(db)
		if cerr != nil {
			return cerr
		}
		total := 0
		for _, n := range removed {
			total += n
		}
		if total > 0 {
			log.WithField("removed", removed).Warn("deleted orphaned rows left by the pre-cascade vehicle sweep")
		}
		return nil
	}); err != nil {
		log.WithError(err).Warn("orphan cleanup")
	}

	// Background sweep: hard-delete soft-deleted vehicles past their purge
	// window, cascading to their children. Hourly, not daily: jobs.Every fires
	// its FIRST tick at T+interval, so a 24-hour job in a service that redeploys
	// more often than daily never runs at all (design OQ-5).
	ctx := context.Background()
	go jobs.Every(ctx, 1*time.Hour, func(ctx context.Context) error {
		_, err := database.WithLeaderLock(db, "vehicle-purge", func() error {
			return vehicle.PurgeExpired(db, admin.DeleteVehicleChildren)
		})
		if err != nil {
			log.WithError(err).Warn("vehicle purge sweep failed")
		}
		return err
	})

	// Background recompute: re-derive status/severity/next_due_* for active
	// maintenance schedules hourly (FR-MAINT-6). Runs under advisory lock so
	// only one replica executes per tick (design A9).
	go jobs.Every(ctx, 1*time.Hour, func(ctx context.Context) error {
		_, err := database.WithLeaderLock(db, "maintenance-recompute", func() error {
			return scheduleProc.RecomputeAll(time.Now().UTC())
		})
		if err != nil {
			log.WithError(err).Warn("maintenance recompute sweep failed")
		}
		return err
	})

	// Transactional-outbox relay (design A8): every 2s, publish unsent outbox
	// rows to Kafka and mark them sent. Runs under an advisory lock so only one
	// replica relays per tick (design A9), preventing duplicate publishes.
	brokers := strings.Split(config.MustGet("KAFKA_BROKERS"), ",")
	producer := events.NewKafkaProducer(brokers)
	go jobs.Every(ctx, 2*time.Second, func(ctx context.Context) error {
		_, err := database.WithLeaderLock(db, "fleet-outbox", func() error {
			return events.RelayOnce(ctx, log, db, producer)
		})
		return err
	})

	// Category accessor for the record list's ?kind= filter. The processor is
	// stateless, so constructing a second one here rather than reshaping
	// maintenancecategory.InitializeRoutes costs nothing.
	categoryProc := maintenancecategory.NewProcessor(log, maintenancecategory.NewProvider(db), maintenancecategory.NewAdministrator(db))

	// Attachment ownership validation (PRD FR-DOC-6). Cluster-internal; the
	// endpoint it calls is kept off the public internet by the priority-200
	// internal-deny rule in the main overlay's ingressroute.
	mediaClient := mediaclient.NewClient(config.Get("MEDIA_INTERNAL_URL", "http://media-service:8080"))

	// ---- Platform admin console ------------------------------------------
	//
	// Registered as its OWN chi group below, a sibling of the authenticated
	// group. Nothing is shared but the JWT middleware: the separation from the
	// ordinary tree is the entire safety argument for a cross-fleet API, and
	// internal/admin/arch_test.go enforces it in both directions (risks.md R7).
	authAdmin := adminclient.NewAuthClient(config.Get("AUTH_INTERNAL_URL", "http://auth-service:8080"))
	mediaAdmin := adminclient.NewMediaClient(config.Get("MEDIA_INTERNAL_URL", "http://media-service:8080"))
	notifAdmin := adminclient.NewNotificationClient(
		config.Get("NOTIFICATION_INTERNAL_URL", "http://notification-service:8080"))

	adminProc := admin.NewProcessor(log, admin.Deps{
		DB:            db,
		Provider:      admin.NewProvider(db),
		Administrator: admin.NewAdministrator(db),
		Auth:          authAdmin,
		AuthUsers:     authAdmin,
		Downstream: []admin.Downstream{
			admin.NamedDownstream{Label: "media", Client: mediaAdmin},
			admin.NamedDownstream{Label: "notification", Client: notifAdmin},
		},
		StatsSources: []admin.StatsSource{
			admin.NamedStatsSource{AttrKey: "users", Service: "auth-service", Fn: authAdmin.Stats},
			admin.NamedStatsSource{AttrKey: "media_objects", Service: "media-service", Fn: mediaAdmin.Stats},
			admin.NamedStatsSource{AttrKey: "notifications", Service: "notification-service", Fn: notifAdmin.Stats},
		},
		// The transfer's two downstream halves. They are the same clients the
		// purge fan-out uses; only the protocol differs.
		MediaReassign:        mediaAdmin,
		NotificationReassign: notifAdmin,
		VehicleStatus:        adminVehicleStatus{vehicles: vehicleProc, deps: vehicleStatusDeps},
		Window:               admin.RecoveryWindow(config.Get("ADMIN_PURGE_RECOVERY_WINDOW", "120h")),
	}, admin.NewTargetResolver(db))

	// Admin purge reaper: hard-delete operations past their recovery window.
	// Hourly for the same reason as the vehicle sweep — jobs.Every's first tick
	// is at T+interval — and additionally because the console shows a countdown
	// to permanence, which a daily cadence would make wrong by up to a day
	// (design OQ-5).
	go jobs.Every(ctx, 1*time.Hour, func(ctx context.Context) error {
		_, err := database.WithLeaderLock(db, "admin-purge-reap", func() error {
			return adminProc.ReapDue(ctx)
		})
		if err != nil {
			log.WithError(err).Warn("admin purge reaper failed")
		}
		return err
	})
	// Abuse control (FR-RATE-1…4). Twenty invites per fleet per day is roughly
	// 3x the largest plausible household fleet, so it never obstructs real use
	// while capping a compromised account's burn on the domain's sending
	// reputation. Five minutes is longer than any mail delay a user would wait
	// through before hitting resend again.
	inviteLimits := invite.Limits{
		CreatePerWindow: config.GetInt("INVITE_RATE_LIMIT_PER_DAY", 20),
		CreateWindow:    24 * time.Hour,
		ResendCooldown:  time.Duration(config.GetInt("INVITE_RESEND_COOLDOWN_SECONDS", 300)) * time.Second,
	}

	if err := server.New(log).
		Use(telemetry.CorrelationID).
		// Internal routes: no JWT, network-restricted (consumed by other services).
		AddRouteInitializer(membership.InitializeInternalRoutes(log, db)).
		AddRouteInitializer(maintenanceschedule.InitializeInternalRoutes(log, db)).
		AddRouteInitializer(invite.InitializeInternalRoutes(log, db, fleet.NewProvider(db))).
		// Protected routes: JWT required.
		AddRouteInitializer(func(r chi.Router) {
			r.Group(func(pr chi.Router) {
				pr.Use(authmw.JWT(keyfn, authmw.WithLogger(log)))
				fleet.InitializeRoutes(log, db, membershipAdmin, membershipProc)(pr)
				membership.InitializeRoutes(log, db, activity.Record)(pr)
				invite.InitializeRoutes(log, db, membershipProc, activity.Record, emitMemberInvited, emitInviteCreated, inviteLimits)(pr)
				vehicle.InitializeRoutes(log, db, membershipProc, vehiclemediaProc, vehicleStatusDeps, activity.Record, emitVehicleCreated)(pr)
				vehiclemedia.InitializeRoutes(log, db, vehicleProc)(pr)
				mileage.InitializeRoutes(log, db, vehicleProc, mileageAdmin)(pr)
				fuel.InitializeRoutes(log, db, vehicleProc, activity.Record, emitFuelLogged, mileageAdmin)(pr)
				maintenancecategory.InitializeRoutes(log, db)(pr)
				maintenancerecord.InitializeRoutes(log, db, vehicleProc, categoryProc, mediaClient, mileageAdmin, completionDeps)(pr)
				maintenanceschedule.InitializeRoutes(log, db, vehicleProc, completionDeps)(pr)
				activity.InitializeRoutes(log, db, vehicleProc)(pr)
				dashboard.InitializeRoutes(log, db, scheduleProc, activityProc, vehicleProc)(pr)
			})
		}).
		// The admin tree: its own group, JWT and nothing else shared. Every
		// handler calls authz.RequirePlatformAdmin; none calls RequireSameFleet.
		// Public paths are gateway-prefixed /api/fleet/admin/…, which match the
		// existing priority-100 /api/fleet router and are NOT matched by the
		// priority-200 internal-deny regex.
		AddRouteInitializer(func(r chi.Router) {
			r.Group(func(ar chi.Router) {
				ar.Use(authmw.JWT(keyfn, authmw.WithLogger(log)))
				admin.InitializeRoutes(log, adminProc)(ar)
			})
		}).
		AddRouteInitializer(func(r chi.Router) {
			r.Get("/healthz", health.Liveness())
			r.Get("/readyz", health.Readiness(func() error { d, _ := db.DB(); return d.Ping() }))
			r.Handle("/metrics", health.Metrics())
		}).
		Run(); err != nil {
		log.WithError(err).Fatal("server stopped")
	}
}

// mustJWKSKeyfunc builds the JWKS keyfunc, retrying up to maxAttempts times
// with the given delay between attempts. Fatals if all attempts fail.
func mustJWKSKeyfunc(log *logrus.Logger, jwksURL string, maxAttempts int, delay time.Duration) jwt.Keyfunc {
	ctx := context.Background()
	var (
		keyfn jwt.Keyfunc
		err   error
	)
	for i := 1; i <= maxAttempts; i++ {
		keyfn, err = authmw.NewJWKSKeyfunc(ctx, jwksURL)
		if err == nil {
			return keyfn
		}
		log.WithError(err).Warnf("JWKS keyfunc attempt %d/%d failed; retrying in %s", i, maxAttempts, delay)
		if i < maxAttempts {
			time.Sleep(delay)
		}
	}
	log.WithError(err).Fatal("JWKS keyfunc init failed after all attempts")
	return nil // unreachable
}

// adminVehicleStatus adapts the vehicle domain's status machinery to the admin
// console's port. The adapter lives here, in the composition root, because it is
// the only place that knows both sides — internal/admin must not import the
// vehicle domain and call its internals directly.
//
// A vehicle that cannot be loaded yields no status rather than an error: the
// fleet inspector should still render the row, which is the same call
// StatusDeps.DeriveStatus already makes on a gather failure.
type adminVehicleStatus struct {
	vehicles *vehicle.Processor
	deps     vehicle.StatusDeps
}

func (a adminVehicleStatus) DeriveStatusByID(vehicleID string, now time.Time) string {
	m, err := a.vehicles.GetByID(vehicleID)
	if err != nil {
		return ""
	}
	// main renamed DeriveStatus to Derive and widened it to a struct carrying
	// last-activity and next-due alongside the status. The console's fleet
	// inspector wants only the status string; a gather failure already yields a
	// zero Derived, so the empty status falls out naturally.
	return a.deps.Derive(m, now).Status
}

// scheduleDueAdapter maps maintenanceschedule's due detail onto the vehicle
// domain's port type, field for field. The mapping lives here, in the
// composition root, so neither domain imports the other. A field renamed or
// removed on either side is a compile error here; a field added is not — the
// keyed literal below leaves it silently zero-valued, so adding a field means
// touching this adapter deliberately, not relying on the compiler to notice.
//
// The previous binding worked by structural typing because the gatherer returned
// a []string. With named struct types on both sides it cannot, which is the
// point: the boundary is now explicit.
type scheduleDueAdapter struct {
	p *maintenanceschedule.Processor
}

func (a scheduleDueAdapter) ScheduleDueByVehicle(vehicleID string) ([]vehicle.ScheduleDue, error) {
	dues, err := a.p.ScheduleDueByVehicle(vehicleID)
	if err != nil {
		return nil, err
	}
	out := make([]vehicle.ScheduleDue, 0, len(dues))
	for _, d := range dues {
		breaches := make([]vehicle.Breach, 0, len(d.Breaches))
		for _, b := range d.Breaches {
			breaches = append(breaches, vehicle.Breach{
				Axis:    b.Axis,
				Days:    b.Days,
				Miles:   b.Miles,
				Urgency: b.Urgency,
			})
		}
		out = append(out, vehicle.ScheduleDue{
			ScheduleID: d.ScheduleID,
			State:      d.State,
			Breaches:   breaches,
		})
	}
	return out, nil
}
