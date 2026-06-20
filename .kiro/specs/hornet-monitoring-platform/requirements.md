# Requirements Document

## Introduction

Hornet is a modern monitoring and observability platform that helps businesses, developers, and infrastructure teams detect outages, performance issues, SSL problems, and service failures before users notice. The platform goes beyond simple uptime checks — it surfaces *why* something failed, *when* it started, *what changed*, *how long* it was down, and *who was notified*. Hornet covers uptime, API health, SSL/domain expiry, Docker containers, server resources, incident management, public status pages, and team collaboration under a single product.

---

## Glossary

- **Monitor**: A configured check targeting a specific endpoint, service, or resource that runs on a defined interval.
- **Check**: A single execution of a Monitor that produces a result (up/degraded/down).
- **Degradation_Threshold**: A configurable response time value (in milliseconds) above which a Monitor is considered degraded. Default: 2000 ms. Configurable range: 500 ms to 10000 ms.
- **Incident**: An automatically created record tracking a service disruption from detection through resolution.
- **Alert**: A notification dispatched to one or more channels when a Monitor transitions to a new state.
- **Status Page**: A publicly accessible web page showing the current health and incident history of selected services.
- **Maintenance Window**: A scheduled time period during which alerts for selected Monitors are suppressed.
- **Agent**: A lightweight process installed on a server to collect and report host-level metrics.
- **Check Interval**: The frequency at which a Monitor performs a Check.
- **Response Time**: The elapsed time in milliseconds between sending a request and receiving a full response.
- **SSL Certificate**: A TLS/SSL certificate associated with a domain or endpoint.
- **Uptime_Monitor**: The subsystem responsible for HTTP/HTTPS/TCP uptime checks.
- **API_Monitor**: The subsystem responsible for structured API health checks with request/response validation.
- **SSL_Monitor**: The subsystem responsible for SSL certificate validity and expiry tracking.
- **Domain_Monitor**: The subsystem responsible for domain registration expiry and DNS status tracking.
- **Docker_Monitor**: The subsystem responsible for Docker container health and resource checks.
- **Server_Agent**: The lightweight installed agent that reports host-level metrics to Hornet.
- **Incident_Manager**: The subsystem that creates, tracks, and resolves Incidents.
- **Alert_Manager**: The subsystem that evaluates alert rules and dispatches notifications.
- **Status_Page**: The subsystem that renders and serves public Status Pages.
- **Scheduler**: The subsystem that triggers Checks at configured intervals.
- **Dashboard**: The authenticated web UI presenting aggregated monitoring data.
- **Audit_Log**: An immutable record of user and system actions within a workspace.
- **Team**: A group of users sharing access to Monitors, Incidents, and Status Pages under a workspace.
- **Role**: A named set of permissions assigned to a Team member (Owner, Admin, Member, Viewer).
- **Workspace**: An isolated organizational unit containing all resources belonging to a customer account.

---

## Requirements

---

### Requirement 1: Uptime Monitoring — HTTP/HTTPS Checks

**User Story:** As a developer, I want Hornet to periodically check my HTTP and HTTPS endpoints so that I am alerted immediately when they become unavailable or slow.

#### Acceptance Criteria

1. THE Scheduler SHALL execute each active HTTP/HTTPS Monitor at its configured Check Interval (30 seconds, 1 minute, 3 minutes, 5 minutes, 10 minutes, 15 minutes, 30 minutes, or 60 minutes).
2. WHEN the Uptime_Monitor performs an HTTP/HTTPS Check, THE Uptime_Monitor SHALL record the HTTP status code, Response Time in milliseconds, and a timestamp.
3. WHEN the HTTP response status code matches the configured expected status code, THE Uptime_Monitor SHALL record the Check result as "up".
4. WHEN the HTTP response status code does not match the configured expected status code, THE Uptime_Monitor SHALL record the Check result as "down".
5. WHEN the HTTP/HTTPS request does not receive a response within the configured timeout (default 30 seconds, configurable 5–60 seconds), THE Uptime_Monitor SHALL record the Check result as "down" with reason "timeout".
6. WHERE keyword validation is enabled, THE Uptime_Monitor SHALL mark a Check as "down" when the response body does not contain the configured keyword string.
7. THE Uptime_Monitor SHALL support HTTP methods GET and HEAD for HTTP/HTTPS checks.
8. THE Uptime_Monitor SHALL support configuring custom HTTP request headers per Monitor.
9. WHEN an HTTP/HTTPS Monitor transitions from "up" to "down", THE Incident_Manager SHALL automatically create a new Incident for that Monitor.
10. WHEN an HTTP/HTTPS Monitor transitions from "down" to "up", THE Incident_Manager SHALL automatically mark the associated open Incident as resolved and record the resolution timestamp.
11. WHEN the Response Time of an HTTP/HTTPS Check exceeds the configured Degradation_Threshold for 2 consecutive Checks, THE Uptime_Monitor SHALL record the Monitor state as "degraded".
12. WHEN a Monitor transitions to the "degraded" state, THE Incident_Manager SHALL NOT automatically create an Incident.
13. WHERE a degradation warning Alert is enabled for a Monitor, WHEN the Monitor enters the "degraded" state, THE Alert_Manager SHALL dispatch a warning Alert to all configured notification channels for that Monitor.
14. WHEN a Monitor records 3 consecutive failed Checks, THE Uptime_Monitor SHALL transition the Monitor state to "down".
15. WHEN a Monitor currently in the "down" state records 2 consecutive successful Checks, THE Uptime_Monitor SHALL transition the Monitor state to "up".

---

### Requirement 2: Uptime Monitoring — TCP Port Checks

**User Story:** As a DevOps engineer, I want Hornet to verify TCP port reachability on my servers so that I can detect network-level failures independently of application-layer health.

#### Acceptance Criteria

1. THE Uptime_Monitor SHALL perform TCP connection checks against a configured hostname and port number.
2. WHEN a TCP connection is established successfully within the configured timeout, THE Uptime_Monitor SHALL record the Check result as "up" and record the connection time in milliseconds.
3. WHEN a TCP connection cannot be established within the configured timeout (default 10 seconds), THE Uptime_Monitor SHALL record the Check result as "down" with reason "connection refused" or "timeout" as appropriate.
4. THE Scheduler SHALL execute each active TCP Monitor at its configured Check Interval.
5. WHERE banner validation is enabled for a TCP Monitor, WHEN a connection is established, THE Uptime_Monitor SHALL compare the received banner string against the configured expected banner value (e.g., SSH, SMTP, or FTP banners).
6. WHEN banner validation is enabled and the received banner string does not match the configured expected banner value, THE Uptime_Monitor SHALL record the Check result as "down" with reason "banner mismatch".
7. WHEN a TCP Monitor records 3 consecutive failed Checks, THE Uptime_Monitor SHALL transition the Monitor state to "down".
8. WHEN a TCP Monitor currently in the "down" state records 2 consecutive successful Checks, THE Uptime_Monitor SHALL transition the Monitor state to "up".

---

### Requirement 3: SSL Certificate Monitoring

**User Story:** As a startup operator, I want Hornet to monitor my SSL certificates and alert me before they expire so that my users never encounter certificate errors.

#### Acceptance Criteria

1. WHEN an HTTP/HTTPS Monitor is active, THE SSL_Monitor SHALL retrieve and store the SSL certificate details (issuer, subject, expiry date, SANs) on each successful TLS handshake.
2. THE SSL_Monitor SHALL calculate and store the number of days remaining until certificate expiry after each Check.
3. WHEN the days remaining until certificate expiry reaches 30, 14, or 7 days, THE Alert_Manager SHALL dispatch an SSL expiry Alert to all configured notification channels for that Monitor.
4. WHEN the SSL certificate presented by an endpoint differs from the previously recorded certificate (fingerprint change), THE Alert_Manager SHALL dispatch a certificate change Alert.
5. WHEN the TLS handshake fails (invalid certificate, expired certificate, hostname mismatch), THE Uptime_Monitor SHALL record the Check result as "down" with a descriptive reason and THE Alert_Manager SHALL dispatch an Alert.
6. THE SSL_Monitor SHALL record the TLS protocol version and cipher suite used during each successful handshake.

---

### Requirement 4: API Monitoring

**User Story:** As a developer, I want to configure structured API health checks with custom request payloads and response validation so that I can verify my API's correctness, not just its availability.

#### Acceptance Criteria

1. THE API_Monitor SHALL support HTTP methods GET, POST, PUT, PATCH, and DELETE for API checks.
2. WHEN configuring an API Monitor, THE Dashboard SHALL allow the user to specify a request body (JSON or form-encoded), custom headers, and authentication credentials (Bearer token, Basic auth, API key header).
3. WHEN an API Check executes, THE API_Monitor SHALL send the configured request and record the HTTP status code, Response Time, and response body up to a maximum of 10 KB; responses exceeding 10 KB SHALL be truncated before storage.
4. WHEN JSON response validation is configured, THE API_Monitor SHALL evaluate each configured JSON path assertion against the first 10 KB of the response body and mark the Check as "down" if any assertion fails.
5. WHEN an API Check status code matches the expected status code and all configured assertions pass, THE API_Monitor SHALL record the result as "up".
6. IF the API_Monitor cannot parse the response body as JSON when JSON validation is configured, THEN THE API_Monitor SHALL record the result as "down" with reason "invalid JSON response".
7. THE Scheduler SHALL execute each active API Monitor at its configured Check Interval.
8. WHEN a Monitor is configured as "Sensitive", THE API_Monitor SHALL NOT store the response body; only the HTTP status code, Response Time, validation result (pass/fail), and timestamp SHALL be recorded.

---

### Requirement 4b: Scheduler Execution Lock

**User Story:** As a platform operator, I want the Scheduler to prevent overlapping monitoring cycles so that duplicate Checks and duplicate Incidents are never created.

#### Acceptance Criteria

1. WHEN the Scheduler starts a monitoring cycle, THE Scheduler SHALL acquire a runner lock for that cycle.
2. IF a runner lock for a monitoring cycle is already active when a new cycle is due, THE Scheduler SHALL skip the new execution without creating duplicate Checks.
3. WHEN a monitoring cycle completes, THE Scheduler SHALL release the runner lock.
4. IF a runner lock has been held for longer than 15 minutes without release, THE Scheduler SHALL automatically clear the stale lock and log a stale lock event.

---

### Requirement 5: Incident Management

**User Story:** As an on-call engineer, I want Hornet to automatically create and track incidents when services fail so that I have a structured record of every disruption including its timeline, duration, and root cause.

#### Acceptance Criteria

1. WHEN the Incident_Manager creates an Incident, THE Incident_Manager SHALL record the Monitor identifier, detection timestamp, failing Check result, and initial status "open".
2. WHEN an Incident is resolved, THE Incident_Manager SHALL record the resolution timestamp and calculate the incident duration in minutes.
3. THE Incident_Manager SHALL maintain a chronological timeline of Check results for the duration of each Incident.
4. WHEN a user assigns a root cause description to an Incident, THE Incident_Manager SHALL store the root cause text and the identifier of the user who provided it.
5. THE Dashboard SHALL display all open Incidents with Monitor name, detection time, duration so far, and last Check result.
6. THE Dashboard SHALL display resolved Incidents with Monitor name, start time, end time, total duration, and root cause if provided.
7. WHEN a Monitor enters a Maintenance Window, THE Incident_Manager SHALL not create new Incidents for that Monitor for the duration of the window.
8. WHILE an Incident is open, THE Incident_Manager SHALL record each subsequent Check result as an Incident timeline event.

---

### Requirement 6: Alerting and Notification Channels

**User Story:** As a team operator, I want to receive alerts through my preferred communication channels when monitors change state so that my team can respond to incidents immediately.

#### Acceptance Criteria

1. THE Alert_Manager SHALL support the following notification channels: Email, Slack (webhook), Telegram (bot), Discord (webhook), and generic webhook.
2. WHEN a Monitor transitions from "up" to "down", THE Alert_Manager SHALL dispatch a downtime Alert to all configured channels for that Monitor within 60 seconds of the Check result being recorded.
3. WHEN a Monitor transitions from "down" to "up", THE Alert_Manager SHALL dispatch a recovery Alert to all configured channels for that Monitor within 60 seconds of the Check result being recorded.
4. WHEN an Alert dispatch fails due to a channel error, THE Alert_Manager SHALL retry the dispatch exactly 3 times using exponential backoff (5 s, 15 s, 35 s after the initial attempt); the Alert SHALL be marked as "failed" only after the third retry attempt has executed and has also failed, resulting in 4 total dispatch attempts before failure is recorded.
5. THE Alert_Manager SHALL record the dispatch status (sent, failed), timestamp, and channel identifier for every Alert attempt.
6. WHERE an escalation policy is configured for a Monitor, THE Alert_Manager SHALL dispatch an escalation Alert to the configured escalation channel (Email, Slack, Telegram, Discord, or generic webhook) when an Incident for that Monitor remains open longer than the configured escalation threshold (default: 30 minutes).
7. WHEN a Monitor is inside a Maintenance Window, THE Alert_Manager SHALL suppress all Alerts for that Monitor.
8. THE Dashboard SHALL allow users to configure and test each notification channel independently.
9. WHEN the Alert_Manager dispatches an Alert via a generic webhook channel, THE Alert_Manager SHALL send an HTTP POST request with a JSON payload containing the following fields: `event` (e.g., "monitor.down", "monitor.up", "monitor.degraded", "ssl.expiry", "domain.expiry"), `monitor_id`, `monitor_name`, `status`, `timestamp` (ISO 8601 UTC), and `message` (human-readable description of the event).

---

### Requirement 7: Dashboard and Reporting

**User Story:** As a business operator, I want a real-time dashboard showing the status of all my monitors, uptime percentages, response times, and recent incidents so that I have full operational visibility at a glance.

#### Acceptance Criteria

1. THE Dashboard SHALL display the current status (up/down/degraded/paused) of every Monitor in the authenticated user's Workspace.
2. THE Dashboard SHALL display the uptime percentage for each Monitor calculated over the last 24 hours, 7 days, and 30 days.
3. THE Dashboard SHALL display a response time chart for each Monitor covering the selected time range (24 hours, 7 days, or 30 days).
4. THE Dashboard SHALL update Monitor statuses and response time data without requiring a full page reload at an interval no greater than 60 seconds.
5. THE Dashboard SHALL display the count of currently open Incidents and list the most recent 5 Incidents.
6. THE Dashboard SHALL display the total number of active Monitors, grouped by status.
7. WHEN a user selects a Monitor, THE Dashboard SHALL display the Monitor's full Check history, incident list, SSL certificate details (if applicable), and configuration summary.

---

### Requirement 8: Public Status Pages

**User Story:** As a startup founder, I want to publish a public status page at a custom subdomain so that my customers can check service health themselves and trust our transparency.

#### Acceptance Criteria

1. THE Status_Page SHALL be accessible at a configured custom subdomain (e.g., `status.company.com`) via HTTPS.
2. WHEN a user configures a custom domain for a Status Page, THE Status_Page SHALL provide a guided DNS setup wizard that validates the required DNS records before activating the custom domain.
3. THE Status_Page SHALL display the current operational status of each Monitor selected by the workspace owner.
4. THE Status_Page SHALL display uptime percentage for each displayed Monitor for the last 90 days in a visual bar format (one bar per day).
5. THE Status_Page SHALL display the list of resolved and open Incidents associated with the displayed Monitors, ordered from most recent to oldest.
6. WHEN a scheduled Maintenance Window is active or upcoming, THE Status_Page SHALL display the maintenance notice with the scheduled start time, end time, and description.
7. THE Status_Page SHALL load within 3 seconds under normal network conditions without requiring user authentication.
8. WHERE a workspace has configured a custom logo and brand color, THE Status_Page SHALL render using those brand assets.
9. THE Status_Page SHALL be rendered as a server-side HTML page to ensure accessibility to all users and web crawlers.

---

### Requirement 9: Maintenance Windows

**User Story:** As a DevOps engineer, I want to schedule maintenance windows for my monitors so that planned downtime does not trigger false-positive alerts or pollute my uptime statistics.

#### Acceptance Criteria

1. THE Dashboard SHALL allow users to create a Maintenance Window with a name, start datetime, end datetime, and a list of affected Monitors.
2. THE Workspace Owner SHALL select the default Workspace timezone during Workspace setup; all Maintenance Window datetimes SHALL be stored internally in UTC and displayed to users in the configured Workspace timezone.
3. WHILE a Maintenance Window is active, THE Alert_Manager SHALL suppress all Alerts for all Monitors associated with that window.
4. WHILE a Maintenance Window is active, THE Incident_Manager SHALL not create new Incidents for Monitors associated with that window.
5. WHILE a Maintenance Window is active, THE Uptime_Monitor SHALL continue executing Checks and recording results but SHALL exclude those results from uptime percentage calculations.
6. WHEN a Maintenance Window ends, THE Scheduler SHALL resume normal Alert and Incident creation behavior for the affected Monitors.
7. THE Dashboard SHALL display all upcoming and active Maintenance Windows with their associated Monitor names, start time, and end time shown in the Workspace timezone.
8. WHERE a recurring Maintenance Window is configured (daily, weekly), THE Scheduler SHALL automatically create the next window instance upon completion of the current window, honoring the configured Workspace timezone for scheduling.

---

### Requirement 10: Domain Monitoring

**User Story:** As an MSP, I want Hornet to track domain registration expiry and DNS status for all client domains so that I can prevent accidental domain loss.

#### Acceptance Criteria

1. THE Domain_Monitor SHALL attempt an RDAP lookup first to retrieve the domain expiry date and registrar for each configured domain; IF the RDAP lookup is unavailable or fails, THEN THE Domain_Monitor SHALL fall back to a WHOIS lookup.
2. IF both RDAP and WHOIS lookups fail for a domain, THEN THE Domain_Monitor SHALL mark the Domain Check result as "unknown" and record the reason for the failure.
3. THE Domain_Monitor SHALL refresh domain registration data at least once every 24 hours.
4. WHEN the days remaining until domain expiry reaches 90, 30, 14, or 7 days, THE Alert_Manager SHALL dispatch a domain expiry Alert to all configured notification channels.
5. THE Domain_Monitor SHALL verify that the domain's DNS resolves to the expected IP address or nameservers and record the result.
6. WHEN the domain's DNS resolution result changes from the previously recorded value, THE Alert_Manager SHALL dispatch a DNS change Alert.
7. THE Dashboard SHALL display domain name, registrar, expiry date, days remaining, and current DNS status for each Domain Monitor.
8. THE Domain_Monitor SHALL execute domain registration and DNS checks on its own independent schedule (at least once every 24 hours) and SHALL NOT be coupled to or triggered by the Monitor Check Interval configured for other Monitor types.

---

### Requirement 11: Docker Container Monitoring

**User Story:** As a DevOps engineer, I want Hornet to monitor my Docker containers so that I am alerted when a container crashes, restarts unexpectedly, or consumes excessive resources.

#### Acceptance Criteria

1. THE Docker_Monitor SHALL require installation of the Server_Agent on the monitored host; direct remote Docker daemon connections SHALL NOT be supported in v1.
2. THE Server_Agent SHALL communicate with the local Docker Engine API and securely report container metrics to Hornet over HTTPS.
3. THE Docker_Monitor SHALL collect and record container status (running, stopped, restarting, exited), restart count, CPU usage percentage, and memory usage in megabytes at each Check interval.
4. WHEN a container transitions from "running" to any non-running state, THE Alert_Manager SHALL dispatch a container down Alert.
5. WHEN a container's restart count increases between two consecutive Checks, THE Alert_Manager SHALL dispatch a container restart Alert including the new restart count.
6. WHERE a CPU or memory threshold is configured, THE Alert_Manager SHALL dispatch a resource threshold Alert when the container's CPU usage or memory usage exceeds the configured threshold for two consecutive Checks.
7. THE Docker_Monitor SHALL collect and record the Docker health check status if a health check is configured in the container's image.
8. THE Dashboard SHALL display container name, status, restart count, CPU%, memory usage, and health check status for each Docker Monitor.

---

### Requirement 12: Server Monitoring Agent

**User Story:** As a homelab user, I want to install a lightweight agent on my servers with a single command so that I can monitor CPU, memory, disk, and running services without opening firewall ports.

#### Acceptance Criteria

1. THE Server_Agent SHALL be installable via a single curl-piped shell command provided in the Dashboard.
2. THE Server_Agent SHALL be supported on the following operating systems in v1: Ubuntu 22.04 and later, Debian 11, Debian 12, RHEL 8 and later, Rocky Linux 8 and later, and AlmaLinux 8 and later.
3. THE Server_Agent SHALL collect and report host metrics including: CPU usage percentage, memory usage percentage, disk usage percentage per mount point, system load average (1/5/15 minute), and network I/O bytes per interface.
4. THE Server_Agent SHALL report metrics to the Hornet platform over HTTPS using an authentication token unique to each installed agent.
5. THE Server_Agent SHALL support both SaaS-hosted and self-hosted Hornet deployments.
6. THE Server_Agent SHALL report metrics at an interval configurable between 30 seconds and 5 minutes.
7. WHEN the Server_Agent has not reported metrics within 3 consecutive expected reporting intervals, THE Alert_Manager SHALL dispatch an agent offline Alert.
8. WHERE service monitoring is configured, THE Server_Agent SHALL check whether each configured service process is running and report its status.
9. WHEN any monitored host metric exceeds a configured threshold for two consecutive reporting intervals, THE Alert_Manager SHALL dispatch a resource threshold Alert specifying the metric name, current value, and threshold value.
10. THE Server_Agent SHALL operate without requiring inbound firewall rules by using outbound HTTPS connections only.

---

### Requirement 13: Team Management and Roles

**User Story:** As a team owner, I want to invite team members and assign roles so that each person has the appropriate level of access to monitors, incidents, and settings.

#### Acceptance Criteria

1. THE Dashboard SHALL support four Roles within a Workspace: Owner, Admin, Member, and Viewer.
2. THE Dashboard SHALL allow users with the Owner or Admin Role to invite new members to the Workspace by email address.
3. WHEN an invitation is accepted, THE Dashboard SHALL assign the invited user the Role specified in the invitation.
4. THE Dashboard SHALL allow the Owner to assign or change the Role of any Team member except the Owner's own Role.
5. THE Dashboard SHALL enforce the following access rules:
   - Owner: full access including billing and workspace deletion
   - Admin: create/edit/delete Monitors, manage Alerts, manage Incidents, manage Maintenance Windows, manage Status Pages, invite Members
   - Member: create Monitors, edit Monitors they created, acknowledge Incidents, view all Workspace data; Member SHALL NOT delete Monitors
   - Viewer: read-only access to all Workspace data
6. THE Dashboard SHALL require Admin or Owner Role to delete any Monitor; a request to delete a Monitor from a Member or Viewer SHALL be rejected.
7. THE Dashboard SHALL allow the Owner to remove any Team member from the Workspace.
8. WHEN a Team member is removed from a Workspace, THE Dashboard SHALL immediately revoke that member's access to all Workspace resources.
9. Members SHALL edit only Monitors they created.
10. Admins and Owners may edit all Monitors within the Workspace.

---

### Requirement 14: Audit Logs

**User Story:** As a compliance officer, I want a tamper-evident audit log of all user actions and system changes so that I can investigate incidents and demonstrate accountability.

#### Acceptance Criteria

1. THE Audit_Log SHALL record an entry for every user-initiated action within a Workspace, including: Monitor created/updated/deleted, Alert channel created/updated/deleted, Status Page created/updated/deleted, Team member invited/removed/role changed, Maintenance Window created/updated/deleted, and Incident acknowledged/resolved.
2. EACH Audit_Log entry SHALL contain: action type, actor user identifier, actor IP address, affected resource type, affected resource identifier, timestamp (UTC), and a before/after snapshot of changed fields.
3. THE Audit_Log SHALL be append-only; no user including the Owner SHALL be able to delete or modify existing log entries.
4. THE Dashboard SHALL display the Audit_Log to users with Owner or Admin Role, filterable by actor, action type, resource type, and date range.
5. THE Audit_Log SHALL retain entries for a minimum of 90 days.
6. WHEN a Monitor's Check Interval or target URL is changed, THE Audit_Log SHALL record the previous and new values in the entry's before/after snapshot.

---

### Requirement 16: Check History and Data Retention

**User Story:** As a developer, I want Hornet to retain historical check data so that I can investigate past incidents and review long-term performance trends.

#### Acceptance Criteria

1. THE Uptime_Monitor SHALL retain individual raw Check results for all users for a minimum of 12 months.
2. THE Dashboard SHALL allow users to query Check history for any Monitor within the retention window, filtered by date range and status.
3. WHEN Check data exceeds the 12-month retention window, THE Uptime_Monitor SHALL permanently delete records older than the retention threshold in a background process that does not impact Check execution performance.
4. WHEN raw Check data is older than 30 days, THE Dashboard SHALL aggregate that data into hourly summaries (uptime %, min/avg/max response time); both the raw Check results and aggregated summaries SHALL remain available until the end of the 12-month retention period.
5. FOR ALL stored Check results, serializing then deserializing a Check result record SHALL produce a record with identical field values (round-trip integrity property).
6. FOR Sensitive Monitors, THE platform SHALL never store raw response bodies regardless of the retention policy.

---

### Requirement 17: Monitor Configuration Validation

**User Story:** As a user, I want Hornet to validate my monitor configuration before saving it so that I don't accidentally create misconfigured monitors that produce meaningless results.

#### Acceptance Criteria

1. WHEN a user submits a Monitor configuration form, THE Dashboard SHALL validate that the target URL is a syntactically valid HTTP or HTTPS URL before saving.
2. WHEN a user submits a TCP Monitor configuration, THE Dashboard SHALL validate that the port number is an integer in the range 1–65535 before saving.
3. WHEN a user submits a Monitor configuration with a Check Interval below 30 seconds, THE Dashboard SHALL reject the configuration and display the minimum allowed interval of 30 seconds.
4. IF a required Monitor configuration field (target, name, Check Interval) is empty or missing, THEN THE Dashboard SHALL reject the form submission and highlight the missing fields.
5. WHERE an API Monitor includes a JSON path assertion, THE Dashboard SHALL validate that the JSON path expression is syntactically valid before saving.
6. WHEN Monitor configuration validation passes, THE Dashboard SHALL save the configuration and activate the Monitor within 10 seconds.

---

### Requirement 18: Monitor Status Badge

**User Story:** As a developer, I want to embed a live status badge for my monitors in READMEs and documentation so that visitors can see current service health at a glance.

#### Acceptance Criteria

1. THE platform SHALL generate a publicly accessible SVG status badge for each Monitor at the URL format: `https://hornet.app/badge/{monitor-id}.svg`
2. THE badge SHALL display the current Monitor status ("UP" or "DOWN") and the 30-day uptime percentage.
3. THE badge SHALL be served with appropriate cache-control headers to reflect status changes within 60 seconds.
4. THE badge SHALL be accessible without authentication.

---

### Requirement 19: Monitor Soft Delete and Data Preservation

**User Story:** As a developer, I want deleted monitors to preserve their associated history so that I don't lose incident records, check history, or audit trail when a monitor is removed.

#### Acceptance Criteria

1. WHEN a Monitor is deleted, THE platform SHALL perform a soft delete, marking the Monitor as deleted without immediately removing it from the database.
2. WHEN a Monitor is soft-deleted, THE platform SHALL preserve all associated Check History, Incidents, Alerts, and Audit Log entries until their respective retention periods expire.
3. Soft-deleted Monitors SHALL NOT be visible in the Dashboard's active Monitor list.
4. WHEN the retention period for a soft-deleted Monitor's data expires, THE platform SHALL permanently delete the Monitor record and all associated data.
