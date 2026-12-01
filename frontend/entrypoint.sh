#!/bin/sh

set -e -x

# Uses following env variables:
# * GATEWAY_IP - address of the API gateway
# * GATEWAY_PORT - gateway port, defaults to no specified port
# * DEMO [true/false] - switch for demo UI, defaults to false.
# * INTEGRATION_VERSION - version of integration service, to be displayed in UI
# * ANNOUNCEMENT - announcement to display in Hosted Mender UI
# * VIRTUAL_DEVICE_ASSETS_URL - base URL of the virtual device kernel, disk images and demo artifacts
# * VIRTUAL_DEVICE_RELAY_URL - Wisp relay (ws:// or wss://) for the virtual devices' network traffic
#   (the "Get started" section with virtual devices is only shown when both are set)
# * VIRTUAL_DEVICE_SERVER_URL - optional, server URL for virtual devices (default: the UI's origin)

HOSTNAME=""

if [ -n "$GATEWAY_IP" ]; then
    HOSTNAME=$GATEWAY_IP
fi

if [ -n "$GATEWAY_PORT" ]; then
    HOSTNAME=$HOSTNAME':'$GATEWAY_PORT
fi

cat >/var/www/mender-gui/dist/env.js <<EOF
  mender_environment = {
    commit: "$GIT_COMMIT_SHA",
    sentry: {
      isReduxEnabled: "$SENTRY_REDUX_ENABLED",
      location: "$SENTRY_DSN",
      replaysSessionSampleRate: ${SENTRY_SESSION_SAMPLE_RATE:-0.1},
      tracesSampleRate: ${SENTRY_TRACES_SAMPLE_RATE:-1.0}
    },
    hostAddress: "$HOSTNAME",
    hostedAnnouncement: "$ANNOUNCEMENT",
    features: {
      hasAiEnabled: "$HAVE_AI_ENABLED",
      hasAuditlogs: "$HAVE_AUDITLOGS",
      hasDeviceConfig: "$HAVE_DEVICECONFIG",
      hasDeviceConnect: "$HAVE_DEVICECONNECT",
      hasDeltaProgress: "$HAVE_DELTA_PROGRESS",
      hasFeedbackEnabled: "$HAVE_FEEDBACK_ENABLED",
      hasMonitor: "$HAVE_MONITOR",
      hasMultitenancy: "$HAVE_MULTITENANT",
      hasReleaseTags: "$HAVE_RELEASE_TAGS",
      hasReporting: "$HAVE_REPORTING",
      isEnterprise: "$HAVE_ENTERPRISE"
    },
    feedbackProbability: "${FEEDBACK_PROBABILITY:-0.3}",
    trackerCode: "$TRACKER_CODE",
    recaptchaSiteKey: "$RECAPTCHA_SITE_KEY",
    stripeAPIKey: "$STRIPE_API_KEY",
    version: "${GIT_COMMIT_TAG:-latest_local}",
    demoArtifactPort: "$DEMO_ARTIFACT_PORT",
    disableOnboarding: "$DISABLE_ONBOARDING",
    virtualDevices: {
      assetsUrl: "$VIRTUAL_DEVICE_ASSETS_URL",
      relayUrl: "$VIRTUAL_DEVICE_RELAY_URL",
      serverUrl: "$VIRTUAL_DEVICE_SERVER_URL"
    }
  }
EOF

if [ "$1" = 'nginx' ]; then
  exec nginx -g 'daemon off;'
fi

exec "$@"
