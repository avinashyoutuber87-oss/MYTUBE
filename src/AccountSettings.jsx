import React, { useEffect, useState } from "react";

const notificationLabels = {
  newSubscriber: "New subscribers",
  newComment: "New comments",
  commentReply: "Comment replies",
  videoLike: "Video likes",
  commentLike: "Comment likes"
};

function buildHeaders(token, hasJsonBody = false) {
  return {
    Authorization: `Bearer ${token}`,
    ...(hasJsonBody ? { "Content-Type": "application/json" } : {})
  };
}

export default function AccountSettings({
  requestApi,
  token,
  user,
  onThemeChange,
  onProfileUpdated,
  onSessionUpdated,
  onWatchVideo
}) {
  const [profile, setProfile] = useState(null);
  const [preferences, setPreferences] = useState(null);
  const [watchHistory, setWatchHistory] = useState([]);
  const [searchHistory, setSearchHistory] = useState([]);
  const [deletionRequest, setDeletionRequest] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [displayName, setDisplayName] = useState(user?.name || "");
  const [username, setUsername] = useState(user?.username || "");
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [deletePassword, setDeletePassword] = useState("");
  const [deleteConfirmation, setDeleteConfirmation] = useState("");
  const [cancelPassword, setCancelPassword] = useState("");

  async function loadAccountSettings() {
    setLoading(true);
    setError("");
    try {
      const [settingsData, watchData, searchData] = await Promise.all([
        requestApi("/account/settings", { headers: buildHeaders(token) }),
        requestApi("/account/watch-history", { headers: buildHeaders(token) }),
        requestApi("/search/history", { headers: buildHeaders(token) })
      ]);
      setProfile(settingsData.profile);
      setPreferences(settingsData.preferences);
      setDeletionRequest(settingsData.deletionRequest);
      setDisplayName(settingsData.profile.name);
      setUsername(settingsData.profile.username || "");
      setWatchHistory(Array.isArray(watchData.videos) ? watchData.videos : []);
      setSearchHistory(Array.isArray(searchData) ? searchData : []);
      onThemeChange(settingsData.preferences.theme, false);
    } catch (loadError) {
      setError(
        loadError instanceof Error ? loadError.message : "Could not load account settings."
      );
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    loadAccountSettings();
  }, [token]);

  async function handleProfileSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await requestApi("/account/profile", {
        method: "PUT",
        headers: buildHeaders(token, true),
        body: JSON.stringify({ displayName, username })
      });
      setProfile(response.profile);
      setDisplayName(response.profile.name);
      setUsername(response.profile.username || "");
      onProfileUpdated(response.profile);
      setNotice("Profile updated.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Profile could not be updated.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePasswordSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await requestApi("/account/password", {
        method: "PUT",
        headers: buildHeaders(token, true),
        body: JSON.stringify({ currentPassword, newPassword, confirmPassword })
      });
      onSessionUpdated(response.token);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setNotice(response.message);
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Password could not be changed.");
    } finally {
      setBusy(false);
    }
  }

  async function handlePreferencesSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await requestApi("/account/settings", {
        method: "PUT",
        headers: buildHeaders(token, true),
        body: JSON.stringify({
          theme: preferences.theme,
          language: preferences.language,
          accountVisibility: preferences.accountVisibility,
          notifications: preferences.notifications
        })
      });
      setPreferences(response.preferences);
      onThemeChange(response.preferences.theme, false);
      setNotice("Preferences saved.");
    } catch (saveError) {
      setError(saveError instanceof Error ? saveError.message : "Preferences could not be saved.");
    } finally {
      setBusy(false);
    }
  }

  async function handleClearWatchHistory() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await requestApi("/account/watch-history", {
        method: "DELETE",
        headers: buildHeaders(token)
      });
      setWatchHistory([]);
      setNotice(
        `Cleared ${response.clearedCount} watch-history entries. Creator view totals were not changed.`
      );
    } catch (clearError) {
      setError(
        clearError instanceof Error ? clearError.message : "Watch history could not be cleared."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveWatchHistoryItem(videoId) {
    setBusy(true);
    setError("");
    try {
      await requestApi(`/account/watch-history/${videoId}`, {
        method: "DELETE",
        headers: buildHeaders(token)
      });
      setWatchHistory(current => current.filter(item => item.id !== videoId));
    } catch (removeError) {
      setError(
        removeError instanceof Error ? removeError.message : "History item could not be removed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleRemoveSearchHistoryItem(item) {
    setBusy(true);
    setError("");
    try {
      await requestApi(`/search/history/${item.id}`, {
        method: "DELETE",
        headers: buildHeaders(token)
      });
      setSearchHistory(current => current.filter(entry => entry.id !== item.id));
    } catch (removeError) {
      setError(
        removeError instanceof Error ? removeError.message : "Search item could not be removed."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleClearSearchHistory() {
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestApi("/search/history", {
        method: "DELETE",
        headers: buildHeaders(token)
      });
      setSearchHistory([]);
      setNotice("Search history cleared.");
    } catch (clearError) {
      setError(
        clearError instanceof Error ? clearError.message : "Search history could not be cleared."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleDeletionRequestSubmit(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      const response = await requestApi("/account/deletion-request", {
        method: "POST",
        headers: buildHeaders(token, true),
        body: JSON.stringify({
          password: deletePassword,
          confirmation: deleteConfirmation
        })
      });
      setDeletionRequest({ id: response.requestId, status: response.status });
      setDeletePassword("");
      setDeleteConfirmation("");
      setNotice(response.message);
    } catch (submitError) {
      setError(
        submitError instanceof Error ? submitError.message : "Deletion request could not be submitted."
      );
    } finally {
      setBusy(false);
    }
  }

  async function handleCancelDeletionRequest(event) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    try {
      await requestApi("/account/deletion-request", {
        method: "DELETE",
        headers: buildHeaders(token, true),
        body: JSON.stringify({ password: cancelPassword })
      });
      setDeletionRequest(current => ({ ...current, status: "cancelled" }));
      setCancelPassword("");
      setNotice("Pending deletion request cancelled; your account remains active.");
    } catch (cancelError) {
      setError(
        cancelError instanceof Error ? cancelError.message : "Deletion request could not be cancelled."
      );
    } finally {
      setBusy(false);
    }
  }

  if (loading) {
    return (
      <section className="account-settings-page">
        <p role="status">Loading account settings...</p>
      </section>
    );
  }

  if (!profile || !preferences) {
    return (
      <section className="account-settings-page">
        <p className="account-settings-error" role="alert">
          {error || "Account settings are unavailable."}
        </p>
        <button type="button" onClick={loadAccountSettings}>
          Try again
        </button>
      </section>
    );
  }

  return (
    <section className="account-settings-page" aria-label="Settings, account, and privacy">
      <header className="account-settings-heading">
        <div>
          <span className="eyebrow">MYTUBE ACCOUNT</span>
          <h1>Settings</h1>
          <p>Manage your profile, privacy, preferences, and personal history.</p>
        </div>
        <span className="account-role-badge">{profile.role}</span>
      </header>

      {error && <p className="account-settings-error" role="alert">{error}</p>}
      {notice && <p className="account-settings-notice" role="status">{notice}</p>}

      <section className="account-settings-card">
        <header>
          <h2>Account profile</h2>
          <p>Your account role cannot be changed here.</p>
        </header>
        <form className="account-settings-form" onSubmit={handleProfileSubmit}>
          <label>
            Display name
            <input
              value={displayName}
              minLength={2}
              maxLength={50}
              onChange={event => setDisplayName(event.target.value)}
              required
            />
          </label>
          <label>
            Username
            <input
              value={username}
              minLength={3}
              maxLength={24}
              pattern="[A-Za-z0-9][A-Za-z0-9._]{2,23}"
              onChange={event => setUsername(event.target.value)}
              required
            />
            <small>3–24 letters, numbers, dots, or underscores.</small>
          </label>
          <label>
            Email
            <input value={profile.email} readOnly />
            <small>Email changes are not enabled in this version.</small>
          </label>
          <label>
            Account created
            <input value={new Date(`${profile.createdAt}Z`).toLocaleDateString()} readOnly />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Saving..." : "Save profile"}
          </button>
        </form>
      </section>

      <section className="account-settings-card">
        <header>
          <h2>Change password</h2>
          <p>Verify your current password. Other active sessions will be invalidated.</p>
        </header>
        <form className="account-settings-form" onSubmit={handlePasswordSubmit}>
          <label>
            Current password
            <input
              type="password"
              autoComplete="current-password"
              value={currentPassword}
              onChange={event => setCurrentPassword(event.target.value)}
              required
            />
          </label>
          <label>
            New password
            <input
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              value={newPassword}
              onChange={event => setNewPassword(event.target.value)}
              required
            />
          </label>
          <label>
            Confirm new password
            <input
              type="password"
              autoComplete="new-password"
              minLength={10}
              maxLength={128}
              value={confirmPassword}
              onChange={event => setConfirmPassword(event.target.value)}
              required
            />
          </label>
          <button type="submit" disabled={busy}>
            {busy ? "Updating..." : "Change password"}
          </button>
        </form>
      </section>

      <section className="account-settings-card">
        <header>
          <h2>Profile and privacy preferences</h2>
          <p>
            Private accounts are hidden from channel search, profile pages, profile images, and
            channel listings. Individually public videos remain public.
          </p>
        </header>
        <form className="account-settings-form" onSubmit={handlePreferencesSubmit}>
          <label>
            Appearance
            <select
              value={preferences.theme}
              onChange={event =>
                setPreferences(current => ({ ...current, theme: event.target.value }))
              }
            >
              <option value="system">Use device setting</option>
              <option value="dark">Dark</option>
              <option value="light">Light</option>
            </select>
          </label>
          <label>
            Language
            <select
              value={preferences.language}
              onChange={event =>
                setPreferences(current => ({ ...current, language: event.target.value }))
              }
            >
              <option value="en">English</option>
              <option value="hi">Hindi</option>
            </select>
            <small>The preference is saved; the wider MyTube interface is currently English.</small>
          </label>
          <label>
            Account visibility
            <select
              value={preferences.accountVisibility}
              onChange={event =>
                setPreferences(current => ({
                  ...current,
                  accountVisibility: event.target.value
                }))
              }
            >
              <option value="public">Public</option>
              <option value="private">Private</option>
            </select>
          </label>
          <fieldset className="account-notification-preferences">
            <legend>Notifications</legend>
            {Object.entries(notificationLabels).map(([key, label]) => (
              <label key={key} className="account-preference-toggle">
                <input
                  type="checkbox"
                  checked={preferences.notifications[key]}
                  onChange={event =>
                    setPreferences(current => ({
                      ...current,
                      notifications: {
                        ...current.notifications,
                        [key]: event.target.checked
                      }
                    }))
                  }
                />
                <span>{label}</span>
              </label>
            ))}
          </fieldset>
          <button type="submit" disabled={busy}>
            {busy ? "Saving..." : "Save preferences"}
          </button>
        </form>
      </section>

      <section className="account-settings-card">
        <header className="account-settings-section-heading">
          <div>
            <h2>Watch history</h2>
            <p>Only you can see your history. Clearing it does not change creator view analytics.</p>
          </div>
          <button
            type="button"
            className="account-secondary-button"
            disabled={busy || watchHistory.length === 0}
            onClick={handleClearWatchHistory}
          >
            Clear history
          </button>
        </header>
        {watchHistory.length === 0 ? (
          <p className="account-settings-empty">No watch history yet.</p>
        ) : (
          <div className="account-history-list">
            {watchHistory.map(item => (
              <article key={item.id} className="account-history-item">
                <button
                  type="button"
                  className="account-history-title"
                  onClick={() => onWatchVideo(item)}
                >
                  <strong>{item.title}</strong>
                  <span>
                    {item.channel_name} · {item.watchCount} plays ·{" "}
                    {new Date(`${item.lastWatchedAt}Z`).toLocaleString()}
                  </span>
                </button>
                <button
                  type="button"
                  className="account-remove-button"
                  disabled={busy}
                  aria-label={`Remove ${item.title} from watch history`}
                  onClick={() => handleRemoveWatchHistoryItem(item.id)}
                >
                  Remove
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="account-settings-card">
        <header className="account-settings-section-heading">
          <div>
            <h2>Search history</h2>
            <p>Search history is private to your account.</p>
          </div>
          <button
            type="button"
            className="account-secondary-button"
            disabled={busy || searchHistory.length === 0}
            onClick={handleClearSearchHistory}
          >
            Clear history
          </button>
        </header>
        {searchHistory.length === 0 ? (
          <p className="account-settings-empty">No saved searches.</p>
        ) : (
          <div className="account-history-list">
            {searchHistory.map(item => (
              <article key={item.id} className="account-history-item">
                <div>
                  <strong>{item.query}</strong>
                  <span>{new Date(`${item.searchedAt}Z`).toLocaleString()}</span>
                </div>
                <button
                  type="button"
                  className="account-remove-button"
                  disabled={busy}
                  aria-label={`Remove search ${item.query}`}
                  onClick={() => handleRemoveSearchHistoryItem(item)}
                >
                  Remove
                </button>
              </article>
            ))}
          </div>
        )}
      </section>

      <section className="account-settings-card account-danger-zone">
        <header>
          <h2>Account deletion request</h2>
          <p>
            Submitting a request does not delete your account or content. An administrator must
            review it. You can cancel a pending request with your password.
          </p>
        </header>
        {deletionRequest?.status === "pending" ? (
          <form className="account-settings-form" onSubmit={handleCancelDeletionRequest}>
            <p className="account-deletion-state">
              Request pending since{" "}
              {deletionRequest.requestedAt
                ? new Date(`${deletionRequest.requestedAt}Z`).toLocaleString()
                : "just now"}
              .
            </p>
            <label>
              Current password to cancel
              <input
                type="password"
                autoComplete="current-password"
                value={cancelPassword}
                onChange={event => setCancelPassword(event.target.value)}
                required
              />
            </label>
            <button type="submit" className="account-secondary-button" disabled={busy}>
              {busy ? "Cancelling..." : "Cancel deletion request"}
            </button>
          </form>
        ) : profile.role === "admin" ? (
          <p className="account-settings-empty">
            Administrator accounts cannot use self-service deletion requests.
          </p>
        ) : (
          <form className="account-settings-form" onSubmit={handleDeletionRequestSubmit}>
            <label>
              Current password
              <input
                type="password"
                autoComplete="current-password"
                value={deletePassword}
                onChange={event => setDeletePassword(event.target.value)}
                required
              />
            </label>
            <label>
              Type DELETE to confirm
              <input
                value={deleteConfirmation}
                onChange={event => setDeleteConfirmation(event.target.value)}
                required
              />
            </label>
            <button
              type="submit"
              className="account-danger-button"
              disabled={busy || deleteConfirmation !== "DELETE"}
            >
              {busy ? "Submitting..." : "Request account deletion"}
            </button>
          </form>
        )}
      </section>
    </section>
  );
}
