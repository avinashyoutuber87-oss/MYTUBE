import React, { useEffect, useState } from "react";

function formatCurrency(cents) {
  return (Number(cents || 0) / 100).toLocaleString(undefined, {
    style: "currency",
    currency: "USD"
  });
}

function ProgressItem({ label, current, required, progress, detail }) {
  return (
    <article className="monetization-progress-item">
      <div>
        <strong>{label}</strong>
        <span>
          {Number(current).toLocaleString()} / {Number(required).toLocaleString()}
        </span>
      </div>
      <progress value={Math.max(0, Math.min(100, progress))} max="100" />
      {detail && <small>{detail}</small>}
    </article>
  );
}

function MonthlyRevenueChart({ reports }) {
  if (!reports.length) return null;
  const ordered = [...reports].reverse();
  const maxCents = Math.max(1, ...ordered.map(item => Number(item.revenueCents)));

  return (
    <div className="monetization-chart" role="img" aria-label="Verified monthly revenue">
      {ordered.map(item => (
        <div key={item.month} className="monetization-chart-column">
          <strong>{formatCurrency(item.revenueCents)}</strong>
          <div className="monetization-chart-track">
            <span
              style={{
                height: `${Math.max(3, (Number(item.revenueCents) / maxCents) * 100)}%`
              }}
            />
          </div>
          <small>{item.month}</small>
        </div>
      ))}
    </div>
  );
}

export function CreatorMonetizationPanel({ requestApi, token }) {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [creatorStatement, setCreatorStatement] = useState("");
  const [originalContentConfirmed, setOriginalContentConfirmed] = useState(false);
  const [policyComplianceConfirmed, setPolicyComplianceConfirmed] = useState(false);
  const [planForm, setPlanForm] = useState({
    name: "",
    monthlyPrice: "",
    benefits: ""
  });
  const [editingPlanId, setEditingPlanId] = useState(null);
  const [supportEnabled, setSupportEnabled] = useState(false);
  const [supportMessage, setSupportMessage] = useState("");

  async function loadMonetization() {
    setLoading(true);
    setError("");
    try {
      const response = await requestApi("/creator/monetization", {
        headers: { Authorization: `Bearer ${token}` }
      });
      setData(response.monetization);
      setSupportEnabled(response.monetization.support.settings.enabled);
      setSupportMessage(response.monetization.support.settings.message);
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Could not load monetization.");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadMonetization();
  }, [token]);

  async function handleApplicationSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestApi("/creator/monetization/applications", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          creatorStatement,
          originalContentConfirmed,
          policyComplianceConfirmed
        })
      });
      setNotice("Application submitted for admin review.");
      setCreatorStatement("");
      await loadMonetization();
    } catch (submitError) {
      setError(submitError instanceof Error ? submitError.message : "Application could not be submitted.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePlanSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const payload = {
      name: planForm.name,
      monthlyPrice: Number(planForm.monthlyPrice),
      benefits: planForm.benefits
        .split("\n")
        .map(line => line.trim())
        .filter(Boolean)
    };

    try {
      await requestApi(
        editingPlanId ? `/creator/membership-plans/${editingPlanId}` : "/creator/membership-plans",
        {
          method: editingPlanId ? "PUT" : "POST",
          headers: {
            Authorization: `Bearer ${token}`,
            "Content-Type": "application/json"
          },
          body: JSON.stringify(payload)
        }
      );
      setPlanForm({ name: "", monthlyPrice: "", benefits: "" });
      setEditingPlanId(null);
      setNotice("Membership plan saved. Checkout remains disabled until payments are configured.");
      await loadMonetization();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Membership plan could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeactivatePlan(planId) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestApi(`/creator/membership-plans/${planId}`, {
        method: "DELETE",
        headers: { Authorization: `Bearer ${token}` }
      });
      setNotice("Membership plan deactivated.");
      await loadMonetization();
    } catch (deactivateError) {
      setError(deactivateError instanceof Error ? deactivateError.message : "Plan could not be deactivated.");
    } finally {
      setBusy(false);
    }
  }

  async function handleSupportSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestApi("/creator/monetization/support-settings", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          enabled: supportEnabled,
          message: supportMessage
        })
      });
      setNotice("Support settings saved. No payments can be collected in this version.");
      await loadMonetization();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Support settings could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) {
    return (
      <section className="monetization-panel">
        <p>Loading monetization...</p>
      </section>
    );
  }

  if (!data) {
    return (
      <section className="monetization-panel">
        <p className="monetization-error" role="alert">{error}</p>
      </section>
    );
  }

  const hasApproved = data.applications.some(app => app.status === "approved");
  const hasPending = data.applications.some(app => app.status === "pending");
  const canApply = data.eligibility.eligible && !hasApproved && !hasPending;

  return (
    <section className="monetization-panel" aria-label="Creator monetization dashboard">
      <header className="monetization-heading">
        <div>
          <span className="eyebrow">CREATOR PROGRAM</span>
          <h2>Monetization</h2>
          <p>Eligibility uses MyTube activity; approval is reviewed by an administrator.</p>
        </div>
        <span className={`monetization-status ${data.eligibility.eligible ? "is-eligible" : ""}`}>
          {data.eligibility.eligible ? "Eligible to apply" : "Not eligible yet"}
        </span>
      </header>

      {error && <p className="monetization-error" role="alert">{error}</p>}
      {notice && <p className="monetization-notice" role="status">{notice}</p>}

      <section className="monetization-subsection">
        <h3>Eligibility progress</h3>
        <p className="monetization-explainer">
          You need at least {data.requirements.minimumSubscribers.toLocaleString()} subscribers
          and either the regular-video watch-hours target or the Shorts views target. Watch time
          is collected from signed-in viewers only and starts with this release; older watch time
          is not available.
        </p>
        <div className="monetization-progress-grid">
          <ProgressItem
            label="Subscribers"
            current={data.eligibility.subscribers.current}
            required={data.eligibility.subscribers.required}
            progress={data.eligibility.subscribers.progress}
          />
          <ProgressItem
            label="Public regular-video watch hours"
            current={data.eligibility.watchHours.current}
            required={data.eligibility.watchHours.required}
            progress={data.eligibility.watchHours.progress}
            detail={`Rolling ${data.eligibility.watchHours.windowDays} days`}
          />
          <ProgressItem
            label="Public Shorts views"
            current={data.eligibility.shortsViews.current}
            required={data.eligibility.shortsViews.required}
            progress={data.eligibility.shortsViews.progress}
            detail={`Rolling ${data.eligibility.shortsViews.windowDays} days`}
          />
        </div>
      </section>

      <section className="monetization-subsection">
        <h3>Application history</h3>
        {data.applications.length === 0 ? (
          <p className="monetization-empty">No applications submitted.</p>
        ) : (
          data.applications.map(application => (
            <article key={application.id} className="monetization-application">
              <div>
                <strong>
                  {application.status[0].toUpperCase() + application.status.slice(1)}
                </strong>
                <small>
                  Submitted {new Date(`${application.submittedAt}Z`).toLocaleString()}
                </small>
              </div>
              {application.rejectionReason && (
                <p>Reason: {application.rejectionReason}</p>
              )}
              <p>{application.creatorStatement}</p>
            </article>
          ))
        )}

        {canApply && (
          <form className="monetization-form" onSubmit={handleApplicationSubmit}>
            <label>
              Creator statement
              <textarea
                value={creatorStatement}
                onChange={event => setCreatorStatement(event.target.value)}
                minLength={20}
                maxLength={2000}
                required
                placeholder="Describe your channel and the original work you publish."
              />
            </label>
            <label className="monetization-check">
              <input
                type="checkbox"
                checked={originalContentConfirmed}
                onChange={event => setOriginalContentConfirmed(event.target.checked)}
                required
              />
              I confirm the content I submit is original or appropriately licensed.
            </label>
            <label className="monetization-check">
              <input
                type="checkbox"
                checked={policyComplianceConfirmed}
                onChange={event => setPolicyComplianceConfirmed(event.target.checked)}
                required
              />
              I confirm my channel follows MyTube policies.
            </label>
            <button type="submit" disabled={busy}>
              {busy ? "Submitting..." : "Submit application"}
            </button>
          </form>
        )}

        {hasPending && (
          <p className="monetization-notice">Your application is awaiting admin review.</p>
        )}
        {hasApproved && (
          <p className="monetization-notice">Your channel has an approved program application.</p>
        )}
      </section>

      <section className="monetization-subsection">
        <h3>Revenue reports</h3>
        <p className="monetization-disclaimer">
          No advertising network is connected. These totals include only verified database records;
          estimates are unavailable and no earnings are being claimed.
        </p>
        <div className="monetization-summary-grid">
          <article>
            <span>Verified earnings</span>
            <strong>{formatCurrency(data.revenue.totalEarningsCents)}</strong>
          </article>
          <article>
            <span>Regular videos</span>
            <strong>{formatCurrency(data.revenue.byType.regularVideoCents)}</strong>
          </article>
          <article>
            <span>Shorts</span>
            <strong>{formatCurrency(data.revenue.byType.shortsCents)}</strong>
          </article>
        </div>

        <MonthlyRevenueChart reports={data.revenue.monthlyReports} />

        {data.revenue.monthlyReports.length > 0 && (
          <div className="monetization-report-list">
            {data.revenue.monthlyReports.map(report => (
              <article key={report.month}>
                <strong>{report.month}</strong>
                <span>{formatCurrency(report.revenueCents)}</span>
              </article>
            ))}
          </div>
        )}

        {data.revenue.videoReports.length > 0 && (
          <div className="monetization-report-list">
            {data.revenue.videoReports.map((report, index) => (
              <article key={`${report.videoId}-${index}`}>
                <strong>{report.title} · {report.uploadType}</strong>
                <span>{formatCurrency(report.revenueCents)}</span>
              </article>
            ))}
          </div>
        )}

        {data.revenue.verifiedRecordCount === 0 && (
          <p className="monetization-empty">No verified revenue records.</p>
        )}
      </section>

      <section className="monetization-subsection">
        <header className="monetization-section-heading">
          <div>
            <h3>Membership plans</h3>
            <p>Plan settings only; no paid memberships can be activated.</p>
          </div>
          <span className="payment-disabled">Payments disabled</span>
        </header>

        <form className="monetization-form plan-form" onSubmit={handlePlanSubmit}>
          <label>
            Plan name
            <input
              value={planForm.name}
              maxLength={40}
              onChange={event => setPlanForm(current => ({ ...current, name: event.target.value }))}
              required
            />
          </label>
          <label>
            Monthly price (USD)
            <input
              type="number"
              min="0.99"
              max="999.99"
              step="0.01"
              value={planForm.monthlyPrice}
              onChange={event =>
                setPlanForm(current => ({ ...current, monthlyPrice: event.target.value }))
              }
              required
            />
          </label>
          <label>
            Benefits (one per line)
            <textarea
              value={planForm.benefits}
              onChange={event =>
                setPlanForm(current => ({ ...current, benefits: event.target.value }))
              }
              placeholder={"Early access\nMember badge"}
              required
            />
          </label>
          <div className="monetization-actions">
            <button type="submit" disabled={busy}>
              {editingPlanId ? "Update plan" : "Add plan"}
            </button>
            {editingPlanId && (
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setEditingPlanId(null);
                  setPlanForm({ name: "", monthlyPrice: "", benefits: "" });
                }}
              >
                Cancel edit
              </button>
            )}
          </div>
        </form>

        {data.membership.plans.map(plan => (
          <article key={plan.id} className="monetization-plan">
            <div>
              <strong>{plan.name} · {formatCurrency(plan.monthlyPriceCents)}/month</strong>
              <span>{plan.isActive ? "Active plan" : "Inactive plan"}</span>
            </div>
            <ul>
              {plan.benefits.map(benefit => (
                <li key={benefit}>{benefit}</li>
              ))}
            </ul>
            <div className="monetization-actions">
              <button
                type="button"
                className="secondary-button"
                onClick={() => {
                  setEditingPlanId(plan.id);
                  setPlanForm({
                    name: plan.name,
                    monthlyPrice: (plan.monthlyPriceCents / 100).toFixed(2),
                    benefits: plan.benefits.join("\n")
                  });
                }}
              >
                Edit
              </button>
              {plan.isActive && (
                <button
                  type="button"
                  className="secondary-button"
                  disabled={busy}
                  onClick={() => handleDeactivatePlan(plan.id)}
                >
                  Deactivate
                </button>
              )}
            </div>
          </article>
        ))}

        {data.membership.members.map(member => (
          <article key={member.id} className="monetization-plan">
            <div>
              <strong>{member.memberName} · {member.planName}</strong>
              <span>{member.status}</span>
            </div>
            <small>
              {member.expiresAt
                ? `Expires ${new Date(`${member.expiresAt}Z`).toLocaleDateString()}`
                : "No expiry recorded"}
            </small>
          </article>
        ))}

        {data.membership.members.length === 0 && (
          <p className="monetization-empty">
            No membership records. Paid membership activation remains unavailable.
          </p>
        )}
      </section>

      <section className="monetization-subsection">
        <h3>Fan support settings</h3>
        <p className="monetization-disclaimer">
          Support can be described, but payment collection is unavailable and no successful
          transaction will be recorded.
        </p>
        <form className="monetization-form" onSubmit={handleSupportSubmit}>
          <label className="monetization-check">
            <input
              type="checkbox"
              checked={supportEnabled}
              onChange={event => setSupportEnabled(event.target.checked)}
            />
            Show my support message on my channel.
          </label>
          <label>
            Support message
            <textarea
              value={supportMessage}
              maxLength={500}
              onChange={event => setSupportMessage(event.target.value)}
            />
          </label>
          <button type="submit" disabled={busy}>
            Save support settings
          </button>
        </form>

        {data.support.history.length > 0 &&
          data.support.history.map(item => (
            <article key={item.id} className="monetization-report-list">
              <div>
                <strong>{item.status}</strong>
                <span>
                  {formatCurrency(item.amountCents)} ·{" "}
                  {new Date(`${item.createdAt}Z`).toLocaleDateString()}
                </span>
              </div>
            </article>
          ))}

        {data.support.history.length === 0 && (
          <p className="monetization-empty">No support transactions are recorded.</p>
        )}
      </section>
    </section>
  );
}

export function AdminMonetizationPanel({ requestApi, token }) {
  const [data, setData] = useState(null);
  const [requirements, setRequirements] = useState(null);
  const [rejectionReasons, setRejectionReasons] = useState({});
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  async function loadAdminMonetization() {
    setLoading(true);
    setError("");
    try {
      const response = await requestApi("/admin/monetization", {
        headers: { Authorization: `Bearer ${token}` }
      });
      setData(response.monetization);
      setRequirements(response.monetization.requirements);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Could not load admin monetization data."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAdminMonetization();
  }, [token]);

  async function handleRequirementsSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await requestApi("/admin/monetization/requirements", {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          minimumSubscribers: Number(requirements.minimumSubscribers),
          watchHoursTarget: Number(requirements.watchHoursTarget),
          shortsViewsTarget: Number(requirements.shortsViewsTarget),
          watchHoursWindowDays: Number(requirements.watchHoursWindowDays),
          shortsViewsWindowDays: Number(requirements.shortsViewsWindowDays)
        })
      });
      setRequirements(response.requirements);
      setNotice("Monetization requirements saved and audit-logged.");
      await loadAdminMonetization();
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Requirements could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function handleReview(application, status) {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestApi(`/admin/monetization/applications/${application.id}`, {
        method: "PATCH",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({
          status,
          ...(status === "rejected" ? { rejectionReason: rejectionReasons[application.id] || "" } : {})
        })
      });
      setNotice(`Application ${status}. Review action has been audit-logged.`);
      await loadAdminMonetization();
    } catch (reviewError) {
      setError(reviewError instanceof Error ? reviewError.message : "Application review failed.");
    } finally {
      setBusy(false);
    }
  }

  if (loading && !data) {
    return (
      <section className="monetization-panel admin-monetization-panel">
        <p>Loading monetization administration...</p>
      </section>
    );
  }

  const updateRequirement = (field, value) =>
    setRequirements(current => ({ ...current, [field]: Number(value) }));

  return (
    <section
      className="monetization-panel admin-monetization-panel"
      aria-label="Admin monetization management"
    >
      <header className="monetization-heading">
        <div>
          <span className="eyebrow">ADMIN CONTROLS</span>
          <h2>Monetization review</h2>
          <p>Manage eligibility policy, applications, and verified reports.</p>
        </div>
        <span className="payment-disabled">Payments disabled</span>
      </header>

      {error && <p className="monetization-error" role="alert">{error}</p>}
      {notice && <p className="monetization-notice" role="status">{notice}</p>}

      {requirements && (
        <form className="monetization-form admin-requirements-form" onSubmit={handleRequirementsSubmit}>
          <h3>Eligibility requirements</h3>
          {[
            ["minimumSubscribers", "Minimum subscribers"],
            ["watchHoursTarget", "Regular-video watch hours"],
            ["watchHoursWindowDays", "Watch-hours rolling days"],
            ["shortsViewsTarget", "Shorts views"],
            ["shortsViewsWindowDays", "Shorts rolling days"]
          ].map(([field, label]) => (
            <label key={field}>
              {label}
              <input
                type="number"
                min={field === "minimumSubscribers" ? 500 : 1}
                value={requirements[field]}
                onChange={event => updateRequirement(field, event.target.value)}
                required
              />
            </label>
          ))}
          <button type="submit" disabled={busy}>
            Save requirements
          </button>
          <p className="monetization-explainer">
            The 500-subscriber floor is enforced by the backend. Either watch-hours or Shorts
            target is required in addition to subscribers.
          </p>
        </form>
      )}

      <section className="monetization-subsection">
        <h3>Applications ({data?.applications.length || 0})</h3>
        {!data?.applications.length && (
          <p className="monetization-empty">No applications have been submitted.</p>
        )}
        {data?.applications.map(application => (
          <article key={application.id} className="monetization-application">
            <div className="monetization-application-heading">
              <div>
                <strong>{application.channelName || application.creatorName}</strong>
                <small>
                  {application.creatorName} · {application.status} ·{" "}
                  {new Date(`${application.submittedAt}Z`).toLocaleString()}
                </small>
              </div>
              <span
                className={`monetization-status ${
                  application.status === "approved" ? "is-eligible" : ""
                }`}
              >
                {application.status}
              </span>
            </div>
            <p>{application.creatorStatement}</p>
            <p className="monetization-explainer">
              Snapshot: {application.metricsSnapshot.eligibility.subscribers.current.toLocaleString()}{" "}
              subscribers, {application.metricsSnapshot.eligibility.watchHours.current.toLocaleString()}{" "}
              watch hours, {application.metricsSnapshot.eligibility.shortsViews.current.toLocaleString()}{" "}
              Shorts views.
            </p>
            <p className="monetization-explainer">
              Original content: {application.originalContentConfirmed ? "confirmed" : "not confirmed"}{" "}
              · Policy compliance:{" "}
              {application.policyComplianceConfirmed ? "confirmed" : "not confirmed"}
            </p>
            {application.rejectionReason && (
              <p>Rejection reason: {application.rejectionReason}</p>
            )}
            {application.status === "pending" && (
              <div className="monetization-review-actions">
                <label>
                  Rejection reason (required to reject)
                  <textarea
                    value={rejectionReasons[application.id] || ""}
                    maxLength={500}
                    onChange={event =>
                      setRejectionReasons(current => ({
                        ...current,
                        [application.id]: event.target.value
                      }))
                    }
                  />
                </label>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => handleReview(application, "approved")}
                >
                  Approve
                </button>
                <button
                  type="button"
                  className="danger-button"
                  disabled={busy || (rejectionReasons[application.id] || "").trim().length < 3}
                  onClick={() => handleReview(application, "rejected")}
                >
                  Reject
                </button>
              </div>
            )}
          </article>
        ))}
      </section>

      <section className="monetization-subsection">
        <h3>Verified financial records</h3>
        <p className="monetization-disclaimer">
          No ad network or payment processor is connected. Only records marked verified by a
          trusted external provider are included.
        </p>
        <div className="monetization-summary-grid">
          <article>
            <span>Verified revenue</span>
            <strong>{formatCurrency(data?.revenue.totalEarningsCents)}</strong>
          </article>
          <article>
            <span>Verified revenue records</span>
            <strong>{Number(data?.revenue.verifiedRecordCount || 0).toLocaleString()}</strong>
          </article>
          <article>
            <span>Payment transactions</span>
            <strong>
              {data?.finance.transactionCounts.reduce((sum, item) => sum + item.count, 0) || 0}
            </strong>
          </article>
        </div>

        <MonthlyRevenueChart reports={data?.revenue.monthlyReports || []} />

        <div className="monetization-report-list">
          {data?.revenue.monthlyReports.map(report => (
            <article key={report.month}>
              <strong>{report.month}</strong>
              <span>{formatCurrency(report.revenueCents)}</span>
            </article>
          ))}
        </div>

        {data?.revenue.verifiedRecordCount === 0 && (
          <p className="monetization-empty">No verified revenue records exist.</p>
        )}
      </section>

      <section className="monetization-subsection">
        <h3>Audit history</h3>
        {!data?.auditLogs.length && (
          <p className="monetization-empty">No monetization actions recorded.</p>
        )}
        <div className="monetization-report-list">
          {data?.auditLogs.map(log => (
            <article key={log.id}>
              <strong>
                {log.action.replaceAll("_", " ")} · {log.actorName || "System"}
              </strong>
              <span>{new Date(`${log.createdAt}Z`).toLocaleString()}</span>
            </article>
          ))}
        </div>
      </section>
    </section>
  );
}
