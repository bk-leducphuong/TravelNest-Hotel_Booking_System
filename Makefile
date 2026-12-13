ENV_FILE ?= server/.env.development
ARGS ?=

.PHONY: infra-mysql infra-redis infra-minio infra-check secrets-check \
	bootstrap-host bootstrap-cluster secrets-push preapply-secrets restore \
	verify-prod \
	secrets-push-cloudflared \
	loadtest loadtest-local loadtest-smoke loadtest-funnel loadtest-funnel-pay \
	loadtest-remote loadtest-cleanup loadtest-cleanup-local \
	loadtest-capacity loadtest-matrix loadtest-compare \
	loadtest-fixtures loadtest-contention loadtest-cleanup-fixture \
	loadtest-soak loadtest-spike loadtest-recovery \
	loadtest-hold-expiry loadtest-financial-fixtures loadtest-refund \
	loadtest-refund-case loadtest-payout-fixtures loadtest-payout loadtest-provider \
	loadtest-hold-scan loadtest-payout-batch-fixtures loadtest-payout-cases loadtest-stripe-check \
	loadtest-dashboard-build loadtest-dashboard \
	loadtest-observe-deployment loadtest-traffic-spread \
	load-test-read load-test-booking

infra-mysql:
	ENV_FILE="$(ENV_FILE)" server/scripts/infra/mysql.sh $(ARGS)

infra-redis:
	ENV_FILE="$(ENV_FILE)" server/scripts/infra/redis.sh $(ARGS)

infra-minio:
	ENV_FILE="$(ENV_FILE)" server/scripts/infra/minio.sh $(ARGS)

# Validate the prod secret templates against deploy/k8s/.env.prod without
# needing the age key or writing anything. Check another file with
#   make secrets-check ARGS=deploy/k8s/.env.prod.example
secrets-check:
	@./deploy/scripts/secrets/seal-prod-secrets.sh --check $(ARGS)

# --- New-VPS bootstrap (see deploy/bootstrap/README.md) -------------------
# Step 1 creates the server and lets cloud-init prepare it.
#   make bootstrap-host SSH_KEY_NAME=my-key            (add DRY_RUN=1 to preview)
# Step 2 installs Argo CD, hands over the age key and applies the root app.
#   make bootstrap-cluster HOST=travelnest-test
# Re-send only the age key:
#   make secrets-push HOST=travelnest-test
HOST ?=
REF ?= master
SSH_USER ?= deploy

bootstrap-host:
	@SSH_KEY_NAME="$(SSH_KEY_NAME)" NAME="$(NAME)" TYPE="$(TYPE)" IMAGE="$(IMAGE)" \
		LOCATION="$(LOCATION)" SSH_ALLOW_CIDR="$(SSH_ALLOW_CIDR)" \
		FIREWALL_NAME="$(FIREWALL_NAME)" CLOUD_INIT_TIMEOUT="$(CLOUD_INIT_TIMEOUT)" \
		DRY_RUN="$(DRY_RUN)" ./deploy/bootstrap/bootstrap-host.sh $(ARGS)

bootstrap-cluster:
	@HOST="$(HOST)" SSH_USER="$(SSH_USER)" REF="$(REF)" \
		SKIP_SECRETS="$(SKIP_SECRETS)" ADOPT="$(ADOPT)" TIMEOUT="$(TIMEOUT)" \
		./deploy/bootstrap/bootstrap-cluster.sh $(ARGS)

secrets-push:
	@HOST="$(HOST)" SSH_USER="$(SSH_USER)" ROTATE="$(ROTATE)" DRY_RUN="$(DRY_RUN)" \
		./deploy/scripts/secrets/push-sops-age.sh $(ARGS)

# Copy the host tunnel credentials into the cluster for the in-cluster
# cloudflared Deployment (see deploy/k8s/infra/cloudflared/README.md).
secrets-push-cloudflared:
	@HOST="$(HOST)" SSH_USER="$(SSH_USER)" TUNNEL_ID="$(TUNNEL_ID)" DRY_RUN="$(DRY_RUN)" \
		./deploy/scripts/secrets/push-cloudflared-credentials.sh $(ARGS)

# bootstrap-cluster runs this automatically (PRE_APPLY=1). Use it directly to
# unblock a sync that is already stuck on a PreSync hook.
preapply-secrets:
	@HOST="$(HOST)" SSH_USER="$(SSH_USER)" DRY_RUN="$(DRY_RUN)" \
		./deploy/scripts/secrets/preapply-prod-secrets.sh $(ARGS)

# Restore a nightly dump. Stop api/worker first or Argo will keep writing:
#   make restore HOST=travelnest-test DUMP=travelnest-20261201T021500Z.sql.gz \
#     ALLOW_NONEMPTY=1 CONFIRM=travelnest
restore:
	@HOST="$(HOST)" SSH_USER="$(SSH_USER)" DUMP="$(DUMP)" CONFIRM="$(CONFIRM)" \
		ALLOW_NONEMPTY="$(ALLOW_NONEMPTY)" ALLOW_WRITERS="$(ALLOW_WRITERS)" \
		FORCE="$(FORCE)" KEEP="$(KEEP)" TIMEOUT="$(TIMEOUT)" DRY_RUN="$(DRY_RUN)" \
		./deploy/scripts/restore/restore-prod.sh $(ARGS)

# Read-only end-to-end check of a deployed environment.
#   make verify-prod HOST=travelnest-test EXPECTED_APPS=10
verify-prod:
	@HOST="$(HOST)" SSH_USER="$(SSH_USER)" EXPECTED_APPS="$(EXPECTED_APPS)" \
		SKIP_HTTP="$(SKIP_HTTP)" SKIP_METRICS="$(SKIP_METRICS)" \
		SKIP_SOPS="$(SKIP_SOPS)" ./deploy/scripts/verify-prod.sh $(ARGS)

infra-check:
	@missing=0; \
	command -v mysql >/dev/null || { echo "missing: mysql"; missing=1; }; \
	command -v redis-cli >/dev/null || { echo "missing: redis-cli"; missing=1; }; \
	command -v mc >/dev/null || { echo "missing: mc"; missing=1; }; \
	command -v curl >/dev/null || { echo "missing: curl"; missing=1; }; \
	exit $$missing

# Load testing. One command each — run.sh resolves the target, the exemption and
# the guest token. See loadtest/RUNBOOK.md.
#
#   make loadtest               read path against prod
#   make loadtest-local         read path against localhost:3000
#   make loadtest-funnel        booking funnel (no payment)
#   make loadtest-funnel-pay    funnel + Stripe test payment
#   make loadtest-remote        read path from an ephemeral Hetzner VM
#   make loadtest-cleanup       delete load-test rows from prod
#   make loadtest-capacity TARGET=local RATE=20 DURATION=10m
#   make loadtest-matrix TARGET=staging
#   make loadtest-compare RESULTS="loadtest/results/run-a loadtest/results/run-b"
#
# Make parses its own flags before the recipe runs, so `make target --duration 10m`
# fails with "unrecognized option". Pass knobs as make variables instead:
#
#   make loadtest-funnel-pay DURATION=10m
#   make loadtest VUS=25 CITY="Da Nang"
#   make loadtest ARGS="--no-preflight"        # anything not covered below
DURATION ?=
VUS ?=
CITY ?=
DATASET ?=
TARGET ?=
VARIANT ?=
RUN ?=
MYSQL_ENV_FILE ?=
RATE ?=
PEAK_RATE ?=
EXPERIMENT ?=
RESULTS ?=
CASE ?=
FIXTURE ?=
ROOMS ?=
GUESTS ?=
YES ?=
BOOKINGS ?=
OUT ?=
COUNT ?=
BASE_URL ?= http://localhost:3000
PROVIDER_URL ?= http://127.0.0.1:4242
STATE_DIR ?= /tmp/tn-provider
PROVIDER_PORT ?= 4242
PROVIDER_SCENARIO ?= loadtest/provider-sim/scenarios/faults.json
FINANCIAL_FIXTURE ?=
OWNER_ID ?=
ACCOUNT_ID ?=
MODE ?=
CONCURRENCY ?=
LIMIT ?=
RUN_ARGS = $(ARGS) $(if $(DURATION),--duration "$(DURATION)") $(if $(VUS),--vus "$(VUS)") $(if $(CITY),--city "$(CITY)") $(if $(DATASET),--dataset "$(DATASET)")
loadtest:
	@./loadtest/scripts/run.sh $(RUN_ARGS)

loadtest-local:
	@./loadtest/scripts/run.sh --local $(RUN_ARGS)

loadtest-smoke:
	@./loadtest/scripts/run.sh --smoke $(RUN_ARGS)

loadtest-funnel:
	@./loadtest/scripts/run.sh --funnel $(RUN_ARGS)

loadtest-funnel-pay:
	@./loadtest/scripts/run.sh --funnel --pay $(RUN_ARGS)

loadtest-remote:
	@./loadtest/scripts/run.sh --remote $(RUN_ARGS)

# Experiments require an explicit target: prod is never an implicit default here.
loadtest-capacity:
	@./loadtest/scripts/run.sh --profile capacity \
		$(if $(TARGET),--target "$(TARGET)") $(if $(RATE),--rate "$(RATE)") $(RUN_ARGS)

loadtest-matrix:
	@./loadtest/scripts/run/run-matrix.sh \
		$(if $(TARGET),--target "$(TARGET)") $(if $(EXPERIMENT),--experiment "$(EXPERIMENT)") \
		$(if $(VARIANT),--variant "$(VARIANT)") $(RUN_ARGS)

loadtest-observe-deployment:
	@./loadtest/scripts/telemetry/observe-deployment.mjs --target "$(or $(TARGET),prod)" --json

loadtest-traffic-spread:
	@node ./loadtest/scripts/telemetry/check-traffic-spread.mjs --run-dir "$(RUN)"

loadtest-compare:
	@node ./loadtest/scripts/analysis/compare-results.mjs $(ARGS) $(RESULTS)

# Endurance / overload. These require an explicit target, like capacity.
loadtest-soak:
	@./loadtest/scripts/run.sh --profile soak \
		$(if $(TARGET),--target "$(TARGET)") $(if $(RATE),--rate "$(RATE)") $(RUN_ARGS)

loadtest-spike:
	@./loadtest/scripts/run.sh --profile spike \
		$(if $(TARGET),--target "$(TARGET)") $(if $(RATE),--rate "$(RATE)") \
		$(if $(PEAK_RATE),--peak-rate "$(PEAK_RATE)") $(RUN_ARGS)

loadtest-recovery:
	@./loadtest/scripts/run.sh --profile recovery \
		$(if $(TARGET),--target "$(TARGET)") $(if $(RATE),--rate "$(RATE)") $(RUN_ARGS)

# Contention: fixture first, then one case (or CASE=all).
loadtest-fixtures:
	@./loadtest/scripts/fixtures/prepare-fixtures.sh $(if $(ROOMS),--rooms "$(ROOMS)") \
		$(if $(GUESTS),--guests "$(GUESTS)") \
		$(if $(FIXTURE),--out "$(FIXTURE)") $(ARGS)

loadtest-contention:
	@./loadtest/scripts/run/run-contention.sh \
		$(if $(TARGET),--target "$(TARGET)") $(if $(FIXTURE),--fixture "$(FIXTURE)") \
		$(if $(CASE),--case "$(CASE)") $(RUN_ARGS)

# Hold-expiry worker/backlog. Burst: COUNT=100. Steady: RATE=5 DURATION=60s.
loadtest-hold-expiry:
	@node ./loadtest/scripts/run/run-hold-expiry.mjs \
		$(if $(FIXTURE),--fixture "$(FIXTURE)") $(if $(RATE),--rate "$(RATE)") \
		$(if $(DURATION),--duration "$(DURATION)") $(if $(COUNT),--count "$(COUNT)") \
		--base-url "$(BASE_URL)" $(ARGS)

# Paid bookings for the refund suite (local provider simulator required).
loadtest-financial-fixtures:
	@node ./loadtest/scripts/fixtures/prepare-financial-fixtures.mjs \
		$(if $(FIXTURE),--fixture "$(FIXTURE)") \
		$(if $(BOOKINGS),--bookings "$(BOOKINGS)") \
		$(if $(OUT),--out "$(OUT)") \
		$(if $(PROVIDER_URL),--provider-url "$(PROVIDER_URL)") $(ARGS)

loadtest-refund:
	@./loadtest/scripts/run/run-refund.sh \
		--target "$(or $(TARGET),local)" $(if $(FIXTURE),--fixture "$(FIXTURE)") $(RUN_ARGS)

loadtest-refund-case:
	@node ./loadtest/scripts/run/run-refund-cases.mjs --case "$(CASE)" \
		$(if $(FIXTURE),--fixture "$(FIXTURE)") --base-url "$(BASE_URL)" \
		$(if $(MYSQL_ENV_FILE),--mysql-env-file "$(MYSQL_ENV_FILE)") $(ARGS)

loadtest-payout-fixtures:
	@node ./loadtest/scripts/fixtures/prepare-payout-fixtures.mjs \
		--financial-fixture "$(FINANCIAL_FIXTURE)" --owner-id "$(OWNER_ID)" \
		--connected-account-id "$(ACCOUNT_ID)" --out "$(OUT)" $(ARGS)

loadtest-payout:
	@node ./loadtest/scripts/run/run-payout.mjs --fixture "$(FIXTURE)" \
		$(if $(MODE),--mode "$(MODE)") $(if $(CONCURRENCY),--concurrency "$(CONCURRENCY)") \
		$(if $(LIMIT),--limit "$(LIMIT)") $(ARGS)

# Competing scans: add real scan-expired-holds jobs to the worker queue.
loadtest-hold-scan:
	@node ./loadtest/scripts/verify/trigger-hold-scan.mjs \
		$(if $(COUNT),--count "$(COUNT)") $(if $(ENV_FILE),--env-file "$(ENV_FILE)") $(ARGS)

# Multi-hotel payout fixtures and the P6 concurrency/reconciliation cases.
loadtest-payout-batch-fixtures:
	@node ./loadtest/scripts/fixtures/prepare-payout-batch-fixtures.mjs \
		--run-id "$(RUN_ID)" --out-dir "$(OUT_DIR)" \
		--provider-url "$(PROVIDER_URL)" --provider-journal "$(PROVIDER_JOURNAL)" \
		$(if $(HOTELS),--hotels "$(HOTELS)") \
		$(if $(BOOKINGS_PER_HOTEL),--bookings-per-hotel "$(BOOKINGS_PER_HOTEL)") \
		$(if $(MYSQL_ENV_FILE),--mysql-env-file "$(MYSQL_ENV_FILE)") $(ARGS)

loadtest-payout-cases:
	@node ./loadtest/scripts/run/run-payout-cases.mjs \
		--fixtures "$(FIXTURES)" --case "$(or $(CASE),all)" \
		$(if $(OUT_DIR),--out-dir "$(OUT_DIR)") \
		$(if $(PROVIDER_URL),--provider-url "$(PROVIDER_URL)") \
		$(if $(CONCURRENCY),--concurrency "$(CONCURRENCY)") \
		$(if $(MYSQL_ENV_FILE),--mysql-env-file "$(MYSQL_ENV_FILE)") $(ARGS)

# Real Stripe test mode, explicit opt-in, $1 maximum.
loadtest-stripe-check:
	@LOADTEST_STRIPE_TEST_MODE=1 node ./loadtest/scripts/verify/check-stripe-test-mode.mjs $(ARGS)

# Read-only results dashboard. Builds the curated dataset and serves it locally.
loadtest-dashboard-build:
	@node ./loadtest/dashboard/build-dashboard.mjs $(ARGS)

loadtest-dashboard:
	@node ./loadtest/dashboard/serve.mjs

# Lab provider simulator. It refuses to start without the explicit opt-in below.
loadtest-provider:
	@PROVIDER_SIM_ALLOW=1 node ./loadtest/provider-sim/server.mjs \
		--state-dir "$(STATE_DIR)" --port "$(PROVIDER_PORT)" \
		--scenario "$(PROVIDER_SCENARIO)" $(ARGS)

loadtest-cleanup-fixture:
	@./loadtest/scripts/fixtures/cleanup.sh --fixture "$(FIXTURE)" $(if $(YES),--yes)

loadtest-cleanup:
	@./loadtest/scripts/fixtures/cleanup.sh

loadtest-cleanup-local:
	@./loadtest/scripts/fixtures/cleanup.sh --local

# Back-compat aliases.
load-test-read: loadtest
load-test-booking: loadtest-funnel
