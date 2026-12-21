
import React, { useEffect, useRef, useState } from "react";
import { createRoot } from "react-dom/client";
import {
  Search, Home, Compass, Clapperboard, Users, Bookmark,
  Clock3, History, Settings, Bell, Plus, Sparkles,
  ThumbsUp, MessageCircle, Share2, Play, Pause, Flame,
  Menu, X, LogOut, UserCircle, Sun, Moon,
  UploadCloud, Video, ChevronDown, Gamepad2,
  GraduationCap, Music2, MonitorPlay, ShieldCheck,
  Volume2, VolumeX, Maximize, SkipForward
} from "lucide-react";
import {
  AdminMonetizationPanel,
  CreatorMonetizationPanel
} from "./Monetization.jsx";
import AccountSettings from "./AccountSettings.jsx";

import "./styles.css";

const API = (import.meta.env.VITE_API_URL || "http://localhost:4000/api")
  .replace(/\/+$/, "");
const ANONYMOUS_VIEW_SESSION_KEY = "mytubeAnonymousViewSession";

const categories = [
  "All", "Technology", "Gaming", "Education",
  "Music", "Entertainment"
];
const socialLinkFields = [
  ["website", "Website"],
  ["youtube", "YouTube"],
  ["instagram", "Instagram"],
  ["tiktok", "TikTok"],
  ["x", "X"],
  ["facebook", "Facebook"]
];

function readLocalSearchHistory() {
  try {
    const stored = JSON.parse(localStorage.getItem("mytubeSearchHistory") || "[]");
    if (!Array.isArray(stored)) return [];
    return stored
      .filter(query => typeof query === "string" && query.trim().length <= 100)
      .slice(0, 15);
  } catch {
    return [];
  }
}

function readVideoDuration(file) {
  return new Promise((resolve, reject) => {
    const source = URL.createObjectURL(file);
    const probe = document.createElement("video");
    const cleanup = () => {
      probe.onloadedmetadata = null;
      probe.onerror = null;
      probe.removeAttribute("src");
      probe.load();
      URL.revokeObjectURL(source);
    };

    probe.preload = "metadata";
    probe.onloadedmetadata = () => {
      const duration = probe.duration;
      cleanup();
      if (Number.isFinite(duration) && duration >= 0) {
        resolve(duration);
      } else {
        reject(new Error("Video duration metadata is unavailable."));
      }
    };
    probe.onerror = () => {
      cleanup();
      reject(new Error("Video duration metadata could not be read."));
    };
    probe.src = source;
  });
}

function readStoredSession() {
  const token = localStorage.getItem("mytubeToken") || "";
  const storedUser = localStorage.getItem("mytubeUser");

  if (!token || !storedUser) {
    localStorage.removeItem("mytubeToken");
    localStorage.removeItem("mytubeUser");
    return { token: "", user: null };
  }

  try {
    const user = JSON.parse(storedUser);
    if (!user || typeof user !== "object" || Array.isArray(user)) {
      throw new Error("Saved user data is not valid.");
    }

    return { token, user };
  } catch (error) {
    console.error("Could not restore the saved MyTube session.", error);
    localStorage.removeItem("mytubeToken");
    localStorage.removeItem("mytubeUser");
    return { token: "", user: null };
  }
}

async function requestApi(endpoint, options) {
  let response;

  try {
    response = await fetch(API + endpoint, options);
  } catch (error) {
    if (error instanceof TypeError) {
      throw new Error("Cannot connect to MyTube. Check that the backend is running.");
    }
    throw error;
  }

  let data;
  try {
    data = await response.json();
  } catch {
    throw new Error("MyTube returned an invalid response. Check the API configuration.");
  }

  if (!response.ok) {
    const error = new Error(
      data && typeof data.message === "string"
        ? data.message
        : "MyTube request failed."
    );
    error.status = response.status;
    throw error;
  }

  return data;
}

function getVideoFileUrl(videoId) {
  return new URL(
    `${API}/videos/${encodeURIComponent(videoId)}/stream`,
    window.location.origin
  ).toString();
}

function getVideoPlaybackUrl(video) {
  if (
    video?.visibility === "unlisted" &&
    typeof video.share_url === "string" &&
    /^\/api\/videos\/unlisted\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/stream$/i.test(video.share_url)
  ) {
    const apiOrigin = new URL(API, window.location.origin).origin;
    return new URL(video.share_url, apiOrigin).toString();
  }

  return getVideoFileUrl(video?.id);
}

function getVideoThumbnailUrl(videoId) {
  return new URL(
    `${API}/videos/${encodeURIComponent(videoId)}/thumbnail`,
    window.location.origin
  ).toString();
}

function getAnonymousViewSessionId() {
  const stored = sessionStorage.getItem(ANONYMOUS_VIEW_SESSION_KEY);
  if (
    typeof stored === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(stored)
  ) {
    return stored;
  }

  const sessionId = crypto.randomUUID();
  sessionStorage.setItem(ANONYMOUS_VIEW_SESSION_KEY, sessionId);
  return sessionId;
}

function getChannelImageUrl(imagePath) {
  if (!imagePath) return "";
  const apiOrigin = new URL(API, window.location.origin).origin;
  return new URL(imagePath, apiOrigin).toString();
}

function getDefaultAnalyticsFilters() {
  const endDate = new Date().toISOString().slice(0, 10);
  const start = new Date(`${endDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - 29);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate,
    granularity: "day"
  };
}

function getAnalyticsRange(days, granularity) {
  const endDate = new Date().toISOString().slice(0, 10);
  const start = new Date(`${endDate}T00:00:00.000Z`);
  start.setUTCDate(start.getUTCDate() - days + 1);
  return {
    startDate: start.toISOString().slice(0, 10),
    endDate,
    granularity
  };
}

function AnalyticsLineChart({ title, series, metric, color, granularity }) {
  const width = 720;
  const height = 220;
  const padding = { top: 18, right: 18, bottom: 34, left: 44 };
  const plotWidth = width - padding.left - padding.right;
  const plotHeight = height - padding.top - padding.bottom;
  const values = series.map(point => Number(point[metric] || 0));
  const minValue = Math.min(0, ...values);
  const maxValue = Math.max(1, ...values);
  const valueSpan = maxValue - minValue || 1;
  const zeroY = padding.top + (maxValue / valueSpan) * plotHeight;
  const points = values.map((value, index) => {
    const x = padding.left + (values.length < 2
      ? plotWidth / 2
      : (index / (values.length - 1)) * plotWidth);
    const y = padding.top + ((maxValue - value) / valueSpan) * plotHeight;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  }).join(" ");
  const firstBucket = series[0]?.bucket || "";
  const lastBucket = series[series.length - 1]?.bucket || "";
  const formatLabel = bucket => {
    if (!bucket) return "";
    const date = new Date(`${granularity === "month" ? `${bucket}-01` : bucket}T00:00:00.000Z`);
    return granularity === "month"
      ? date.toLocaleDateString(undefined, { month: "short", year: "2-digit", timeZone: "UTC" })
      : date.toLocaleDateString(undefined, { month: "short", day: "numeric", timeZone: "UTC" });
  };

  return (
    <article className="analytics-chart-card">
      <header>
        <div>
          <h3>{title}</h3>
          <p>{values.reduce((sum, value) => sum + value, 0).toLocaleString()} in selected range</p>
        </div>
      </header>
      {series.length > 0 ? (
        <svg
          className="analytics-chart"
          viewBox={`0 0 ${width} ${height}`}
          role="img"
          aria-label={`${title} over time`}
          preserveAspectRatio="none"
        >
          <line
            x1={padding.left}
            x2={width - padding.right}
            y1={zeroY}
            y2={zeroY}
            className="analytics-chart-axis"
          />
          <polyline
            points={points}
            fill="none"
            stroke={color}
            strokeWidth="3"
            strokeLinejoin="round"
            strokeLinecap="round"
            vectorEffect="non-scaling-stroke"
          />
          <text x={padding.left} y={height - 8} className="analytics-chart-label">
            {formatLabel(firstBucket)}
          </text>
          <text
            x={width - padding.right}
            y={height - 8}
            textAnchor="end"
            className="analytics-chart-label"
          >
            {formatLabel(lastBucket)}
          </text>
        </svg>
      ) : (
        <p className="analytics-empty">No activity for this range.</p>
      )}
    </article>
  );
}

function AnalyticsFilterPanel({ value, onChange, onApply, onPreset, loading }) {
  const today = new Date().toISOString().slice(0, 10);
  return (
    <form
      className="analytics-filter-panel"
      onSubmit={event => {
        event.preventDefault();
        onApply();
      }}
    >
      <label>
        From
        <input
          type="date"
          value={value.startDate}
          max={today}
          onChange={event => onChange(current => ({
            ...current,
            startDate: event.target.value
          }))}
          required
        />
      </label>
      <label>
        To
        <input
          type="date"
          value={value.endDate}
          max={today}
          onChange={event => onChange(current => ({
            ...current,
            endDate: event.target.value
          }))}
          required
        />
      </label>
      <label>
        Group by
        <select
          value={value.granularity}
          onChange={event => onChange(current => ({
            ...current,
            granularity: event.target.value
          }))}
        >
          <option value="day">Daily</option>
          <option value="week">Weekly</option>
          <option value="month">Monthly</option>
        </select>
      </label>
      <button type="submit" disabled={loading}>
        {loading ? "Updating..." : "Apply range"}
      </button>
      <div className="analytics-range-presets" aria-label="Quick date ranges">
        {[[7, "7 days"], [30, "30 days"], [90, "90 days"], [365, "12 months"]]
          .map(([days, label]) => (
            <button
              type="button"
              key={days}
              disabled={loading}
              onClick={() => onPreset(Number(days))}
            >
              {label}
            </button>
          ))}
      </div>
    </form>
  );
}

function AuthenticatedVideo({ videoId, token, className }) {
  const [source, setSource] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    let cancelled = false;
    let objectUrl = "";

    async function loadPreview() {
      try {
        const response = await fetch(`${API}/videos/${videoId}/stream`, {
          headers: { Authorization: "Bearer " + token }
        });

        if (!response.ok) {
          throw new Error("Video preview is unavailable.");
        }

        objectUrl = URL.createObjectURL(await response.blob());
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          return;
        }

        setSource(objectUrl);
      } catch (loadError) {
        if (!cancelled) {
          setError(
            loadError instanceof Error
              ? loadError.message
              : "Video preview is unavailable."
          );
        }
      }
    }

    loadPreview();

    return () => {
      cancelled = true;
      if (objectUrl) {
        URL.revokeObjectURL(objectUrl);
      }
    };
  }, [videoId, token]);

  if (error) {
    return <div className={`${className} protected-video-message`}>{error}</div>;
  }

  if (!source) {
    return <div className={`${className} protected-video-message`}>Loading preview...</div>;
  }

  return (
    <video
      className={className}
      src={source}
      controls
      playsInline
      preload="metadata"
    />
  );
}

function formatPlaybackTime(value) {
  if (!Number.isFinite(value) || value < 0) return "0:00";
  const minutes = Math.floor(value / 60);
  const seconds = Math.floor(value % 60).toString().padStart(2, "0");
  return `${minutes}:${seconds}`;
}

function getNotificationDescription(type) {
  const descriptions = {
    new_subscriber: "subscribed to your channel",
    new_comment: "commented on your video",
    comment_reply: "replied to your comment",
    video_like: "liked your video",
    comment_like: "liked your comment"
  };
  return descriptions[type] || "sent you a notification";
}

function VideoPlayer({ video, onView, onWatchTime, token }) {
  const videoRef = useRef(null);
  const playerRef = useRef(null);
  const viewRecordedRef = useRef(false);
  const watchCallbackRef = useRef(onWatchTime);
  const watchSessionRef = useRef(null);
  const watchReadyRef = useRef(false);
  const lastWatchSampleRef = useRef({ position: 0, timestamp: 0 });
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [volume, setVolume] = useState(1);
  const [muted, setMuted] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(1);
  const [playerError, setPlayerError] = useState("");
  const [thumbnailUrl, setThumbnailUrl] = useState("");

  watchCallbackRef.current = onWatchTime;

  useEffect(() => {
    let objectUrl = "";
    const controller = new AbortController();

    setThumbnailUrl("");

    if (!video?.thumbnail_filename) {
      return () => controller.abort();
    }

    let endpoint = `/videos/${encodeURIComponent(video.id)}/thumbnail`;

    if (video.visibility === "unlisted" && typeof video.share_url === "string") {
      const match = video.share_url.match(
        /\/videos\/unlisted\/([^/?#]+)\/stream(?:[?#]|$)/
      );

      if (match) {
        endpoint = `/videos/unlisted/${encodeURIComponent(match[1])}/thumbnail`;
      }
    }

    const headers = token
      ? { Authorization: `Bearer ${token}` }
      : {};

    fetch(API + endpoint, {
      headers,
      signal: controller.signal
    })
      .then(response => {
        if (!response.ok) throw new Error("Thumbnail unavailable.");
        return response.blob();
      })
      .then(blob => {
        if (controller.signal.aborted) return;
        objectUrl = URL.createObjectURL(blob);
        setThumbnailUrl(objectUrl);
      })
      .catch(error => {
        if (error.name !== "AbortError") setThumbnailUrl("");
      });

    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [video?.id, video?.thumbnail_filename, video?.visibility, video?.share_url, token]);

  useEffect(() => {
    const element = videoRef.current;
    if (!element) return undefined;
    const syncDuration = () => setDuration(element.duration || 0);
    const syncTime = () => setCurrentTime(element.currentTime || 0);
    const syncPlayState = () => setPlaying(!element.paused);
    const syncVolume = () => {
      setVolume(element.volume);
      setMuted(element.muted);
    };
    const startTracking = () => {
      lastWatchSampleRef.current = {
        position: element.currentTime || 0,
        timestamp: Date.now()
      };
      if (!watchCallbackRef.current) return;
      if (watchSessionRef.current) return;
      const sessionId = crypto.randomUUID();
      watchSessionRef.current = sessionId;
      watchReadyRef.current = false;
      Promise.resolve(watchCallbackRef.current(video.id, sessionId, 0))
        .then(result => {
          if (watchSessionRef.current === sessionId) {
            watchSessionRef.current = result.sessionId || sessionId;
            watchReadyRef.current = true;
          }
        })
        .catch(() => {
          if (watchSessionRef.current === sessionId) {
            watchSessionRef.current = null;
            watchReadyRef.current = false;
          }
        });
    };
    const resetWatchSample = () => {
      lastWatchSampleRef.current = {
        position: element.currentTime || 0,
        timestamp: Date.now()
      };
    };

    element.addEventListener("loadedmetadata", syncDuration);
    element.addEventListener("durationchange", syncDuration);
    element.addEventListener("timeupdate", syncTime);
    element.addEventListener("play", syncPlayState);
    element.addEventListener("play", startTracking);
    element.addEventListener("pause", syncPlayState);
    element.addEventListener("seeking", resetWatchSample);
    element.addEventListener("volumechange", syncVolume);
    const timer = window.setInterval(() => {
      if (
        element.paused ||
        element.ended ||
        document.visibilityState !== "visible" ||
        !watchReadyRef.current ||
        !watchSessionRef.current
      ) {
        return;
      }
      const now = Date.now();
      const elapsedSeconds = Math.floor(
        (now - lastWatchSampleRef.current.timestamp) / 1000
      );
      const position = element.currentTime || 0;
      const advanced = position - lastWatchSampleRef.current.position;
      lastWatchSampleRef.current = { position, timestamp: now };
      if (elapsedSeconds < 1 || advanced < 0.25) return;
      Promise.resolve(watchCallbackRef.current(
        video.id,
        watchSessionRef.current,
        Math.min(15, elapsedSeconds)
      )).catch(() => setPlayerError("Watch-time tracking is temporarily unavailable."));
    }, 10000);

    return () => {
      window.clearInterval(timer);
      element.removeEventListener("loadedmetadata", syncDuration);
      element.removeEventListener("durationchange", syncDuration);
      element.removeEventListener("timeupdate", syncTime);
      element.removeEventListener("play", syncPlayState);
      element.removeEventListener("play", startTracking);
      element.removeEventListener("pause", syncPlayState);
      element.removeEventListener("seeking", resetWatchSample);
      element.removeEventListener("volumechange", syncVolume);
    };
  }, [video.id]);

  async function togglePlayback() {
    const element = videoRef.current;
    if (!element) return;
    setPlayerError("");
    if (element.paused) {
      try {
        await element.play();
        if (!viewRecordedRef.current) {
          viewRecordedRef.current = true;
          onView(video.id);
        }
      } catch {
        setPlayerError("Playback could not start. Try again.");
      }
    } else {
      element.pause();
    }
  }

  async function enterFullscreen() {
    if (!playerRef.current?.requestFullscreen) {
      setPlayerError("Fullscreen is not supported by this browser.");
      return;
    }
    try {
      await playerRef.current.requestFullscreen();
    } catch {
      setPlayerError("Fullscreen could not be opened.");
    }
  }

  function changeVolume(value) {
    const nextVolume = Number(value);
    setVolume(nextVolume);
    setMuted(nextVolume === 0);
    if (videoRef.current) {
      videoRef.current.volume = nextVolume;
      videoRef.current.muted = nextVolume === 0;
    }
  }

  function toggleMute() {
    const element = videoRef.current;
    if (!element) return;
    element.muted = !element.muted;
    setMuted(element.muted);
  }

  function changeSpeed(value) {
    const nextSpeed = Number(value);
    setSpeed(nextSpeed);
    if (videoRef.current) videoRef.current.playbackRate = nextSpeed;
  }

  return (
    <div
      className={`player-frame ${video.upload_type === "Short Video" ? "player-frame-short" : ""}`}
      ref={playerRef}
    >
      <video
        ref={videoRef}
        className="watch-video"
        src={getVideoPlaybackUrl(video)}
        poster={thumbnailUrl || undefined}
        playsInline
        preload="metadata"
        onClick={togglePlayback}
        onError={() => setPlayerError("This video could not be loaded.")}
        aria-label={video.title}
      />
      {playerError && <p className="player-error" role="alert">{playerError}</p>}
      <div className="player-controls">
        <input
          className="player-seek"
          type="range"
          min="0"
          max={duration || 0}
          step="0.1"
          value={Math.min(currentTime, duration || 0)}
          onChange={event => {
            const nextTime = Number(event.target.value);
            setCurrentTime(nextTime);
            if (videoRef.current) videoRef.current.currentTime = nextTime;
          }}
          aria-label="Seek video"
          style={{ "--seek-progress": `${duration ? (currentTime / duration) * 100 : 0}%` }}
        />
        <div className="player-control-row">
          <div className="player-control-group">
            <button type="button" onClick={togglePlayback} aria-label={playing ? "Pause" : "Play"}>
              {playing ? <Pause size={19} fill="currentColor" /> : <Play size={19} fill="currentColor" />}
            </button>
            <button type="button" onClick={toggleMute} aria-label={muted ? "Unmute" : "Mute"}>
              {muted || volume === 0 ? <VolumeX size={19} /> : <Volume2 size={19} />}
            </button>
            <input
              className="player-volume"
              type="range"
              min="0"
              max="1"
              step="0.05"
              value={muted ? 0 : volume}
              onChange={event => changeVolume(event.target.value)}
              aria-label="Volume"
            />
            <span className="player-time">{formatPlaybackTime(currentTime)} / {formatPlaybackTime(duration)}</span>
          </div>
          <div className="player-control-group">
            <label className="player-speed">
              <span>Speed</span>
              <select value={speed} onChange={event => changeSpeed(event.target.value)} aria-label="Playback speed">
                {[0.5, 0.75, 1, 1.25, 1.5, 1.75, 2].map(rate => (
                  <option value={rate} key={rate}>{rate}x</option>
                ))}
              </select>
            </label>
            <button type="button" onClick={enterFullscreen} aria-label="Fullscreen">
              <Maximize size={18} />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function getDarkModeForPreference(preference) {
  if (preference === "light") return false;
  if (preference === "system") {
    return window.matchMedia("(prefers-color-scheme: dark)").matches;
  }
  return true;
}

function App() {
  const [session, setSession] = useState(readStoredSession);
  const { token, user } = session;
  const notificationsMenuRef = useRef(null);

  const [isSignup, setIsSignup] = useState(false);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [authMessage, setAuthMessage] = useState("");
  const [authLoading, setAuthLoading] = useState(false);
  const [verificationHash] = useState(() => {
    const match = window.location.hash.match(/^#verify-email=([a-f0-9]{64})$/i);
    return match ? match[1] : "";
  });
  const verificationStartedRef = useRef(false);

  const [themePreference, setThemePreference] = useState(
    () => localStorage.getItem("mytubeTheme") || "dark"
  );
  const [darkMode, setDarkMode] = useState(
    () => getDarkModeForPreference(localStorage.getItem("mytubeTheme") || "dark")
  );
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [activeNav, setActiveNav] = useState("Home");
  const [activeCategory, setActiveCategory] = useState("All");
  const [search, setSearch] = useState("");
  const searchBoxRef = useRef(null);
  const [searchDropdownOpen, setSearchDropdownOpen] = useState(false);
  const [searchSuggestions, setSearchSuggestions] = useState({ videos: [], channels: [] });
  const [searchSuggestionIndex, setSearchSuggestionIndex] = useState(-1);
  const [searchSuggestionError, setSearchSuggestionError] = useState("");
  const [searchHistory, setSearchHistory] = useState(readLocalSearchHistory);
  const [searchHistoryError, setSearchHistoryError] = useState("");
  const [searchResults, setSearchResults] = useState(null);
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState("");
  const [searchFilters, setSearchFilters] = useState({
    type: "all", category: "all", date: "any", duration: "any",
    sort: "relevance", page: 1, pageSize: 20, channelId: null
  });
  const [channelPageUserId, setChannelPageUserId] = useState(null);
  const [channelProfile, setChannelProfile] = useState(null);
  const [channelMonetization, setChannelMonetization] = useState(null);
  const [channelVideosResult, setChannelVideosResult] = useState(null);
  const [channelTab, setChannelTab] = useState("videos");
  const [channelVideoPage, setChannelVideoPage] = useState(1);
  const [channelLoading, setChannelLoading] = useState(false);
  const [channelError, setChannelError] = useState("");
  const [channelNotice, setChannelNotice] = useState("");
  const [channelReload, setChannelReload] = useState(0);
  const [channelEditMode, setChannelEditMode] = useState(false);
  const [channelSaving, setChannelSaving] = useState(false);
  const [channelImageBusy, setChannelImageBusy] = useState("");
  const [channelForm, setChannelForm] = useState({
    channelName: "",
    description: "",
    socialLinks: {}
  });

  const [showUpload, setShowUpload] = useState(false);
  const [videoTitle, setVideoTitle] = useState("");
  const [videoDescription, setVideoDescription] = useState("");
  const [videoCategory, setVideoCategory] = useState("Technology");
  const [videoVisibility, setVideoVisibility] = useState("public");

  // NEW: Regular Video / Short Video
  const [uploadType, setUploadType] = useState("Regular Video");

  const [videoFile, setVideoFile] = useState(null);
  const [thumbnailFile, setThumbnailFile] = useState(null);
  const [videoDurationSeconds, setVideoDurationSeconds] = useState(null);
  const [uploadMessage, setUploadMessage] = useState("");
  const [uploading, setUploading] = useState(false);
  const [publicVideos, setPublicVideos] = useState([]);
  const [publicVideosLoading, setPublicVideosLoading] = useState(false);
  const [publicVideosError, setPublicVideosError] = useState("");
  const [publicVideosReload, setPublicVideosReload] = useState(0);
  const [notifications, setNotifications] = useState([]);
  const [notificationsUnreadCount, setNotificationsUnreadCount] = useState(0);
  const [notificationsLoading, setNotificationsLoading] = useState(false);
  const [notificationsError, setNotificationsError] = useState("");
  const [notificationsReload, setNotificationsReload] = useState(0);
  const [notificationsOpen, setNotificationsOpen] = useState(false);
  const [highlightedCommentId, setHighlightedCommentId] = useState(null);
  const [watchVideo, setWatchVideo] = useState(null);
  const [playerNotice, setPlayerNotice] = useState("");
  const [playerActionBusy, setPlayerActionBusy] = useState(false);
  const [shortVideos, setShortVideos] = useState([]);
  const [shortsLoading, setShortsLoading] = useState(false);
  const [shortsReload, setShortsReload] = useState(0);
  const [shortsError, setShortsError] = useState("");
  const shortsViewsRecordedRef = useRef(new Set());
  const [likedShorts, setLikedShorts] = useState({});
  const [subscribedChannels, setSubscribedChannels] = useState({});
  const [videoComments, setVideoComments] = useState([]);
  const [commentsLoading, setCommentsLoading] = useState(false);
  const [commentsError, setCommentsError] = useState("");
  const [commentsReload, setCommentsReload] = useState(0);
  const [commentDraft, setCommentDraft] = useState("");
  const [commentSort, setCommentSort] = useState("newest");
  const [replyingToComment, setReplyingToComment] = useState(null);
  const [editingComment, setEditingComment] = useState(null);
  const [commentActionBusy, setCommentActionBusy] = useState(false);
  const [shortsNotice, setShortsNotice] = useState("");
  const [creatorVideos, setCreatorVideos] = useState([]);
  const [creatorVideosLoading, setCreatorVideosLoading] = useState(false);
  const [creatorVideosError, setCreatorVideosError] = useState("");
  const [creatorVideosReload, setCreatorVideosReload] = useState(0);
  const [creatorNotice, setCreatorNotice] = useState("");
  const [creatorAnalytics, setCreatorAnalytics] = useState(null);
  const [creatorAnalyticsLoading, setCreatorAnalyticsLoading] = useState(false);
  const [creatorAnalyticsError, setCreatorAnalyticsError] = useState("");
  const [creatorAnalyticsFilters, setCreatorAnalyticsFilters] = useState(
    getDefaultAnalyticsFilters
  );
  const [creatorAnalyticsDraft, setCreatorAnalyticsDraft] = useState(
    getDefaultAnalyticsFilters
  );
  const [adminAnalytics, setAdminAnalytics] = useState(null);
  const [adminAnalyticsLoading, setAdminAnalyticsLoading] = useState(false);
  const [adminAnalyticsError, setAdminAnalyticsError] = useState("");
  const [adminAnalyticsFilters, setAdminAnalyticsFilters] = useState(
    getDefaultAnalyticsFilters
  );
  const [adminAnalyticsDraft, setAdminAnalyticsDraft] = useState(
    getDefaultAnalyticsFilters
  );
  const [editingVideo, setEditingVideo] = useState(null);
  const [adminVideos, setAdminVideos] = useState([]);
  const [adminVideosLoading, setAdminVideosLoading] = useState(false);
  const [adminVideosError, setAdminVideosError] = useState("");
  const [adminVideosReload, setAdminVideosReload] = useState(0);
  const [adminNotice, setAdminNotice] = useState("");
  const [reviewReasons, setReviewReasons] = useState({});
  const [reviewingVideo, setReviewingVideo] = useState(null);
  const [adminUsers, setAdminUsers] = useState([]);
  const [adminUsersLoading, setAdminUsersLoading] = useState(false);
  const [adminUsersError, setAdminUsersError] = useState("");
  const [adminUsersReload, setAdminUsersReload] = useState(0);
  const [adminUsersNotice, setAdminUsersNotice] = useState("");
  const [adminUserSearch, setAdminUserSearch] = useState("");
  const [adminUserRoleFilter, setAdminUserRoleFilter] = useState("all");
  const [updatingAdminUserId, setUpdatingAdminUserId] = useState(null);
  const searchRequestRef = useRef(null);

  useEffect(() => {
    if (!verificationHash || verificationStartedRef.current) return;
    verificationStartedRef.current = true;
    setAuthLoading(true);
    setAuthMessage("Verifying your email...");

    requestApi("/verify-email", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ token: verificationHash })
    }).then(data => {
      localStorage.setItem("mytubeToken", data.token);
      localStorage.setItem("mytubeUser", JSON.stringify(data.user));
      setSession({ token: data.token, user: data.user });
      window.history.replaceState(
        null,
        "",
        window.location.pathname + window.location.search
      );
    }).catch(error => {
      setAuthMessage(
        error instanceof Error ? error.message : "Email verification failed."
      );
    }).finally(() => {
      setAuthLoading(false);
    });
  }, [verificationHash]);

  function applyThemePreference(preference, persist = true) {
    if (!["dark", "light", "system"].includes(preference)) return;
    setThemePreference(preference);
    setDarkMode(getDarkModeForPreference(preference));
    localStorage.setItem("mytubeTheme", preference);
    if (persist && token) {
      requestApi("/account/settings", {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ theme: preference })
      }).catch(error => {
        setPlayerNotice(
          error instanceof Error ? error.message : "Theme preference could not be saved."
        );
      });
    }
  }

  useEffect(() => {
    if (themePreference !== "system") return undefined;
    const mediaQuery = window.matchMedia("(prefers-color-scheme: dark)");
    const updateSystemTheme = event => setDarkMode(event.matches);
    mediaQuery.addEventListener("change", updateSystemTheme);
    return () => mediaQuery.removeEventListener("change", updateSystemTheme);
  }, [themePreference]);

  function handleAccountProfileUpdated(profile) {
    setSession(current => {
      const updatedUser = {
        ...current.user,
        name: profile.name,
        username: profile.username,
        email: profile.email,
        role: profile.role
      };
      localStorage.setItem("mytubeUser", JSON.stringify(updatedUser));
      return { ...current, user: updatedUser };
    });
  }

  function handleAccountSessionUpdated(nextToken) {
    localStorage.setItem("mytubeToken", nextToken);
    setSession(current => ({ ...current, token: nextToken }));
  }

  async function runSearch(queryValue, filterUpdates = {}) {
    const query = queryValue.trim();
    if (!query) {
      setSearchError("Enter a search term to continue.");
      return;
    }

    const filters = { ...searchFilters, ...filterUpdates, page: filterUpdates.page || 1 };
    setSearchFilters(filters);
    setSearch(query);
    setSearchError("");
    setSearchLoading(true);
    setSearchDropdownOpen(false);
    setSearchSuggestionIndex(-1);
    setActiveNav("Search");

    if (!token) {
      const recent = [query, ...readLocalSearchHistory().filter(
        item => item.toLowerCase() !== query.toLowerCase()
      )].slice(0, 15);
      try {
        localStorage.setItem("mytubeSearchHistory", JSON.stringify(recent));
        setSearchHistory(recent);
      } catch {
        setSearchHistoryError("Browser storage is unavailable; recent searches cannot be saved.");
      }
    }

    searchRequestRef.current?.abort();
    const controller = new AbortController();
    searchRequestRef.current = controller;
    try {
      const result = await requestApi("/search", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          ...(token ? { Authorization: "Bearer " + token } : {})
        },
        body: JSON.stringify({ query, ...filters }),
        signal: controller.signal
      });
      if (searchRequestRef.current === controller) {
        setSearchResults(result);
        if (token) {
          const history = await requestApi("/search/history", {
            headers: { Authorization: "Bearer " + token },
            signal: controller.signal
          });
          setSearchHistory(Array.isArray(history) ? history : []);
        }
      }
    } catch (error) {
      if (error?.name !== "AbortError" && searchRequestRef.current === controller) {
        setSearchError(error instanceof Error ? error.message : "Search failed.");
        setSearchResults(null);
      }
    } finally {
      if (searchRequestRef.current === controller) {
        searchRequestRef.current = null;
        setSearchLoading(false);
      }
    }
  }

  async function deleteSearchHistoryItem(item) {
    try {
      if (token && typeof item === "object") {
        await requestApi(`/search/history/${item.id}`, {
          method: "DELETE",
          headers: { Authorization: "Bearer " + token }
        });
        setSearchHistory(current => current.filter(entry => entry.id !== item.id));
      } else {
        const query = typeof item === "string" ? item : item.query;
        const next = searchHistory.filter(value =>
          (typeof value === "string" ? value : value.query) !== query
        );
        localStorage.setItem("mytubeSearchHistory", JSON.stringify(next));
        setSearchHistory(next);
      }
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : "Could not delete history.");
    }
  }

  async function clearSearchHistory() {
    try {
      if (token) {
        await requestApi("/search/history", {
          method: "DELETE",
          headers: { Authorization: "Bearer " + token }
        });
      } else {
        localStorage.removeItem("mytubeSearchHistory");
      }
      setSearchHistory([]);
    } catch (error) {
      setSearchError(error instanceof Error ? error.message : "Could not clear history.");
    }
  }

  function selectSearchSuggestion(item) {
    if (item.kind === "video") {
      setSearchDropdownOpen(false);
      if (!token) {
        runSearch(item.title);
        return;
      }
      setWatchVideo(item);
      return;
    }
    setSearchDropdownOpen(false);
    openChannelProfile(item.user_id);
  }

  function openChannelProfile(userId) {
    const channelId = Number(userId);
    if (!Number.isSafeInteger(channelId) || channelId < 1) return;
    setWatchVideo(null);
    setChannelPageUserId(channelId);
    setChannelProfile(null);
    setChannelVideosResult(null);
    setChannelTab("videos");
    setChannelVideoPage(1);
    setChannelEditMode(false);
    setChannelNotice("");
    setChannelError("");
    setActiveNav("Channel");
    setSidebarOpen(false);
  }

  function handleSearchSubmit(event) {
    event.preventDefault();
    if (searchSuggestionIndex >= 0) {
      const suggestions = [
        ...searchSuggestions.videos.map(item => ({ ...item, kind: "video" })),
        ...searchSuggestions.channels.map(item => ({ ...item, kind: "channel" }))
      ];
      const selected = suggestions[searchSuggestionIndex];
      if (selected) {
        selectSearchSuggestion(selected);
        return;
      }
    }
    runSearch(search);
  }

  useEffect(() => {
    if (!watchVideo) return undefined;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    function closeOnEscape(event) {
      if (event.key === "Escape") setWatchVideo(null);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
    };
  }, [watchVideo]);

  useEffect(() => {
    if (!videoFile) {
      setVideoDurationSeconds(null);
      return undefined;
    }

    let cancelled = false;
    setVideoDurationSeconds(null);
    readVideoDuration(videoFile).then(duration => {
      if (!cancelled) setVideoDurationSeconds(duration);
    }).catch(error => {
      if (!cancelled) {
        setUploadMessage(
          error instanceof Error ? `${error.message} Duration filters may not include this upload.` : "Video duration metadata could not be read."
        );
      }
    });
    return () => { cancelled = true; };
  }, [videoFile]);

  useEffect(() => {
    if (!notificationsOpen) return undefined;
    function closeNotifications(event) {
      if (!notificationsMenuRef.current?.contains(event.target)) {
        setNotificationsOpen(false);
      }
    }
    window.addEventListener("mousedown", closeNotifications);
    return () => window.removeEventListener("mousedown", closeNotifications);
  }, [notificationsOpen]);

  useEffect(() => {
    if (!searchDropdownOpen || search.trim().length < 2) {
      setSearchSuggestions({ videos: [], channels: [] });
      setSearchSuggestionError("");
      return undefined;
    }

    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setSearchSuggestionError("");
      try {
        const query = encodeURIComponent(search.trim());
        const suggestions = await requestApi(`/search/suggestions?q=${query}`, {
          headers: token ? { Authorization: "Bearer " + token } : {},
          signal: controller.signal
        });
        setSearchSuggestions({
          videos: Array.isArray(suggestions.videos) ? suggestions.videos : [],
          channels: Array.isArray(suggestions.channels) ? suggestions.channels : []
        });
        setSearchSuggestionIndex(-1);
      } catch (error) {
        if (error?.name !== "AbortError") {
          setSearchSuggestionError(
            error instanceof Error ? error.message : "Suggestions are unavailable."
          );
        }
      }
    }, 300);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [search, searchDropdownOpen, token]);

  useEffect(() => {
    if (!token) {
      setSearchHistory(readLocalSearchHistory());
      setSearchHistoryError("");
      return undefined;
    }
    let cancelled = false;
    requestApi("/search/history", {
      headers: { Authorization: "Bearer " + token }
    }).then(history => {
      if (!cancelled) {
        setSearchHistory(Array.isArray(history) ? history : []);
        setSearchHistoryError("");
      }
    }).catch(error => {
      if (!cancelled) {
        setSearchHistoryError(
          error instanceof Error ? error.message : "Could not load search history."
        );
      }
    });
    return () => { cancelled = true; };
  }, [token]);

  useEffect(() => {
    if (!searchDropdownOpen) return undefined;
    function closeSearchDropdown(event) {
      if (!searchBoxRef.current?.contains(event.target)) {
        setSearchDropdownOpen(false);
      }
    }
    window.addEventListener("mousedown", closeSearchDropdown);
    return () => window.removeEventListener("mousedown", closeSearchDropdown);
  }, [searchDropdownOpen]);

  useEffect(() => {
    if (!token) {
      setNotifications([]);
      setNotificationsUnreadCount(0);
      return undefined;
    }

    let cancelled = false;
    async function loadNotifications() {
      if (!cancelled) setNotificationsLoading(true);
      try {
        const data = await requestApi("/notifications?limit=50", {
          headers: { Authorization: "Bearer " + token }
        });
        if (!cancelled) {
          setNotifications(Array.isArray(data.notifications) ? data.notifications : []);
          setNotificationsUnreadCount(Number(data.unreadCount) || 0);
          setNotificationsError("");
        }
      } catch (error) {
        if (!cancelled) {
          setNotificationsError(
            error instanceof Error ? error.message : "Could not load notifications."
          );
        }
      } finally {
        if (!cancelled) setNotificationsLoading(false);
      }
    }

    loadNotifications();
    const refresh = window.setInterval(loadNotifications, 45000);
    return () => {
      cancelled = true;
      window.clearInterval(refresh);
    };
  }, [token, notificationsReload]);

  useEffect(() => {
    if (!watchVideo) {
      setVideoComments([]);
      setCommentsError("");
      return undefined;
    }

    let cancelled = false;
    const videoId = watchVideo.id;
    setVideoComments([]);
    async function loadComments() {
      setCommentsLoading(true);
      setCommentsError("");
      try {
        const data = await requestApi(
          `/videos/${videoId}/comments?sort=${commentSort}`,
          { headers: token ? { Authorization: "Bearer " + token } : {} }
        );
        if (!cancelled) {
          setVideoComments(Array.isArray(data.comments) ? data.comments : []);
          setWatchVideo(current =>
            current?.id === videoId ? { ...current, comment_count: data.count } : current
          );
          const syncCount = videos => videos.map(video =>
            video.id === videoId ? { ...video, comment_count: data.count } : video
          );
          setPublicVideos(syncCount);
          setShortVideos(syncCount);
        }
      } catch (error) {
        if (!cancelled) {
          setCommentsError(
            error instanceof Error ? error.message : "Could not load comments."
          );
        }
      } finally {
        if (!cancelled) setCommentsLoading(false);
      }
    }

    loadComments();
    return () => { cancelled = true; };
  }, [watchVideo?.id, commentSort, commentsReload, token]);

  useEffect(() => {
    if (!highlightedCommentId || !videoComments.some(
      comment => comment.id === highlightedCommentId
    )) return undefined;
    const timeout = window.setTimeout(() => {
      document.getElementById(`comment-${highlightedCommentId}`)?.scrollIntoView({
        behavior: "smooth",
        block: "center"
      });
    }, 100);
    return () => window.clearTimeout(timeout);
  }, [highlightedCommentId, videoComments]);

  useEffect(() => {
    if (activeNav !== "Shorts" || !token) {
      return undefined;
    }

    let cancelled = false;

    async function loadShorts() {
      setShortsLoading(true);
      setShortsError("");
      setShortsNotice("");

      try {
        const data = await requestApi("/videos/shorts", {
          headers: token ? { Authorization: "Bearer " + token } : {}
        });
        const videos = Array.isArray(data.videos)
          ? data.videos.filter(video => video.upload_type === "Short Video")
          : [];

        if (!cancelled) {
          setShortVideos(videos);
          setLikedShorts(current => videos.reduce((next, video) => ({
            ...next,
            [video.id]: Boolean(video.is_liked)
          }), current));
          setSubscribedChannels(current => videos.reduce((next, video) => ({
            ...next,
            [video.user_id]: Boolean(video.is_subscribed)
          }), current));
        }
      } catch (error) {
        if (!cancelled) {
          setShortsError(
            error instanceof Error ? error.message : "Could not load Shorts."
          );
        }
      } finally {
        if (!cancelled) {
          setShortsLoading(false);
        }
      }
    }

    loadShorts();

    return () => {
      cancelled = true;
    };
  }, [activeNav, shortsReload, token]);

  useEffect(() => {
    if (!token || activeNav === "Shorts" || activeNav === "Admin Dashboard") {
      return undefined;
    }

    let cancelled = false;

    async function loadPublicVideos() {
      setPublicVideosLoading(true);
      setPublicVideosError("");

      try {
        const data = await requestApi("/videos/public", {
          headers: token ? { Authorization: "Bearer " + token } : {}
        });
        const videos = Array.isArray(data.videos)
          ? data.videos.filter(
            video => video.visibility === "public" && video.status === "approved"
          )
          : [];

        if (!cancelled) {
          setPublicVideos(videos);
          setLikedShorts(current => videos.reduce((next, video) => ({
            ...next,
            [video.id]: Boolean(video.is_liked)
          }), current));
          setSubscribedChannels(current => videos.reduce((next, video) => ({
            ...next,
            [video.user_id]: Boolean(video.is_subscribed)
          }), current));
        }
      } catch (error) {
        if (!cancelled) {
          setPublicVideosError(
            error instanceof Error ? error.message : "Could not load videos."
          );
        }
      } finally {
        if (!cancelled) {
          setPublicVideosLoading(false);
        }
      }
    }

    loadPublicVideos();

    return () => {
      cancelled = true;
    };
  }, [activeNav, publicVideosReload, token]);

  useEffect(() => {
    if (activeNav !== "Channel" || !channelPageUserId) return undefined;
    let cancelled = false;
    const headers = token ? { Authorization: "Bearer " + token } : {};

    async function loadChannel() {
      setChannelLoading(true);
      setChannelError("");
      try {
        const [profileData, videosData, monetizationData] = await Promise.all([
          requestApi(`/channels/${channelPageUserId}`, { headers }),
          channelTab === "about"
            ? Promise.resolve(null)
            : requestApi(
              `/channels/${channelPageUserId}/videos?type=${channelTab}&page=${channelVideoPage}`,
              { headers }
            ),
          requestApi(`/channels/${channelPageUserId}/monetization`, { headers })
        ]);
        if (cancelled) return;
        const profile = profileData.profile;
        setChannelProfile(profile);
        setChannelMonetization(monetizationData);
        setChannelForm({
          channelName: profile.channelName,
          description: profile.description,
          socialLinks: { ...profile.socialLinks }
        });
        setChannelVideosResult(videosData);
        setSubscribedChannels(current => ({
          ...current,
          [profile.userId]: Boolean(profile.isSubscribed)
        }));
      } catch (error) {
        if (!cancelled) {
          setChannelError(
            error instanceof Error ? error.message : "Could not load this channel."
          );
        }
      } finally {
        if (!cancelled) setChannelLoading(false);
      }
    }

    loadChannel();
    return () => { cancelled = true; };
  }, [activeNav, channelPageUserId, channelTab, channelVideoPage, channelReload, token]);

  useEffect(() => {
    if (!showUpload || !token) {
      return undefined;
    }

    let cancelled = false;

    async function loadCreatorVideos() {
      setCreatorVideosLoading(true);
      setCreatorVideosError("");

      try {
        const data = await requestApi("/videos/my", {
          headers: { Authorization: "Bearer " + token }
        });

        if (!cancelled) {
          setCreatorVideos(Array.isArray(data.videos) ? data.videos : []);
        }
      } catch (error) {
        if (!cancelled) {
          setCreatorVideosError(
            error instanceof Error ? error.message : "Could not load your videos."
          );
        }
      } finally {
        if (!cancelled) {
          setCreatorVideosLoading(false);
        }
      }
    }

    loadCreatorVideos();

    return () => {
      cancelled = true;
    };
  }, [showUpload, token, creatorVideosReload]);

  useEffect(() => {
    if (!showUpload || !token) return undefined;
    let cancelled = false;

    async function loadCreatorAnalytics() {
      setCreatorAnalyticsLoading(true);
      setCreatorAnalyticsError("");
      try {
        const query = new URLSearchParams(creatorAnalyticsFilters).toString();
        const data = await requestApi(`/creator/analytics?${query}`, {
          headers: { Authorization: "Bearer " + token }
        });
        if (!cancelled) setCreatorAnalytics(data.analytics);
      } catch (error) {
        if (!cancelled) {
          setCreatorAnalyticsError(
            error instanceof Error ? error.message : "Could not load analytics."
          );
        }
      } finally {
        if (!cancelled) setCreatorAnalyticsLoading(false);
      }
    }

    loadCreatorAnalytics();
    return () => { cancelled = true; };
  }, [showUpload, token, creatorVideosReload, creatorAnalyticsFilters]);

  useEffect(() => {
    if (activeNav !== "Admin Dashboard" || user?.role !== "admin" || !token) {
      return undefined;
    }

    let cancelled = false;
    async function loadAdminAnalytics() {
      setAdminAnalyticsLoading(true);
      setAdminAnalyticsError("");
      try {
        const query = new URLSearchParams(adminAnalyticsFilters).toString();
        const data = await requestApi(`/admin/analytics?${query}`, {
          headers: { Authorization: "Bearer " + token }
        });
        if (!cancelled) setAdminAnalytics(data.analytics);
      } catch (error) {
        if (!cancelled) {
          setAdminAnalyticsError(
            error instanceof Error ? error.message : "Could not load creator analytics."
          );
        }
      } finally {
        if (!cancelled) setAdminAnalyticsLoading(false);
      }
    }

    loadAdminAnalytics();
    return () => { cancelled = true; };
  }, [activeNav, user?.role, token, adminAnalyticsFilters]);

  useEffect(() => {
    if (activeNav !== "Admin Dashboard" || user?.role !== "admin" || !token) {
      return undefined;
    }

    let cancelled = false;

    async function loadPendingVideos() {
      setAdminVideosLoading(true);
      setAdminVideosError("");
      setAdminNotice("");

      try {
        const data = await requestApi("/admin/videos/pending", {
          headers: { Authorization: "Bearer " + token }
        });

        if (!cancelled) {
          setAdminVideos(Array.isArray(data.videos) ? data.videos : []);
        }
      } catch (error) {
        if (!cancelled) {
          setAdminVideosError(
            error instanceof Error ? error.message : "Could not load pending videos."
          );
        }
      } finally {
        if (!cancelled) {
          setAdminVideosLoading(false);
        }
      }
    }

    loadPendingVideos();

    return () => {
      cancelled = true;
    };
  }, [activeNav, adminVideosReload, token, user?.role]);

  useEffect(() => {
    if (activeNav !== "Admin Dashboard" || user?.role !== "admin" || !token) {
      return undefined;
    }

    let cancelled = false;

    async function loadAdminUsers() {
      setAdminUsersLoading(true);
      setAdminUsersError("");

      try {
        const data = await requestApi("/admin/users", {
          headers: { Authorization: "Bearer " + token }
        });

        if (!cancelled) {
          setAdminUsers(Array.isArray(data.users) ? data.users : []);
        }
      } catch (error) {
        if (!cancelled) {
          setAdminUsersError(
            error instanceof Error ? error.message : "Could not load users."
          );
        }
      } finally {
        if (!cancelled) {
          setAdminUsersLoading(false);
        }
      }
    }

    loadAdminUsers();

    return () => {
      cancelled = true;
    };
  }, [activeNav, adminUsersReload, token, user?.role]);

  function updateVideoEngagement(videoId, patch) {
    const updateList = videos => videos.map(video =>
      video.id === videoId ? { ...video, ...patch } : video
    );
    setPublicVideos(updateList);
    setShortVideos(updateList);
    setWatchVideo(current =>
      current?.id === videoId ? { ...current, ...patch } : current
    );
  }

  async function recordVideoView(videoId) {
    try {
      const result = await requestApi(`/videos/${videoId}/view`, {
        method: "POST",
        headers: token
          ? { Authorization: "Bearer " + token }
          : { "X-MyTube-View-Session": getAnonymousViewSessionId() }
      });
      if (!result.counted) return;
      const current = watchVideo?.id === videoId ? watchVideo.views || 0 : 0;
      updateVideoEngagement(videoId, { views: current + 1 });
    } catch (error) {
      setPlayerNotice(
        error instanceof Error ? error.message : "Could not record this view."
      );
      throw error;
    }
  }

  async function recordVideoWatchTime(videoId, sessionId, watchedSeconds) {
    try {
      return await requestApi(`/videos/${videoId}/watch-time`, {
        method: "POST",
        headers: {
          ...(token ? { Authorization: "Bearer " + token } : {}),
          "Content-Type": "application/json"
        },
        body: JSON.stringify({ sessionId, watchedSeconds })
      });
    } catch (error) {
      setPlayerNotice(
        error instanceof Error ? error.message : "Could not record watch time."
      );
      throw error;
    }
  }

  async function toggleVideoLike(video) {
    if (!token) {
      setPlayerNotice("Log in to like videos.");
      return;
    }
    if (playerActionBusy) return;
    setPlayerActionBusy(true);
    setPlayerNotice("");
    try {
      const data = await requestApi(`/videos/${video.id}/like`, {
        method: "POST",
        headers: { Authorization: "Bearer " + token }
      });
      setLikedShorts(current => ({ ...current, [video.id]: data.liked }));
      updateVideoEngagement(video.id, {
        is_liked: data.liked,
        likes: Number(data.likes)
      });
    } catch (error) {
      setPlayerNotice(error instanceof Error ? error.message : "Could not update like.");
    } finally {
      setPlayerActionBusy(false);
    }
  }

  async function toggleChannelSubscription(video) {
    if (!token) {
      const notice = "Log in to subscribe to channels.";
      setPlayerNotice(notice);
      setChannelNotice(notice);
      return;
    }
    if (playerActionBusy) return;
    setPlayerActionBusy(true);
    setPlayerNotice("");
    try {
      const data = await requestApi(`/channels/${video.user_id}/subscribe`, {
        method: "POST",
        headers: { Authorization: "Bearer " + token }
      });
      setSubscribedChannels(current => ({
        ...current,
        [video.user_id]: data.subscribed
      }));
      const patchCreator = videos => videos.map(item =>
        item.user_id === video.user_id
          ? {
            ...item,
            is_subscribed: data.subscribed,
            subscribers: Number(data.subscribers)
          }
          : item
      );
      setPublicVideos(patchCreator);
      setShortVideos(patchCreator);
      setWatchVideo(current =>
        current?.user_id === video.user_id
          ? {
            ...current,
            is_subscribed: data.subscribed,
            subscribers: Number(data.subscribers)
          }
          : current
      );
      setChannelProfile(current =>
        current?.userId === video.user_id
          ? {
            ...current,
            isSubscribed: data.subscribed,
            subscribers: Number(data.subscribers)
          }
          : current
      );
      setChannelNotice(data.subscribed ? "You subscribed to this channel." : "Subscription removed.");
    } catch (error) {
      const message = error instanceof Error
        ? error.message
        : "Could not update subscription.";
      setPlayerNotice(message);
      setChannelError(message);
    } finally {
      setPlayerActionBusy(false);
    }
  }

  async function saveChannelProfile(event) {
    event.preventDefault();
    if (!token || !channelProfile?.isOwner || channelSaving) return;
    setChannelSaving(true);
    setChannelError("");
    setChannelNotice("");
    try {
      const data = await requestApi(`/channels/${channelProfile.userId}/profile`, {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(channelForm)
      });
      setChannelProfile(data.profile);
      setChannelForm({
        channelName: data.profile.channelName,
        description: data.profile.description,
        socialLinks: { ...data.profile.socialLinks }
      });
      setChannelEditMode(false);
      setChannelNotice("Channel profile saved.");
    } catch (error) {
      setChannelError(
        error instanceof Error ? error.message : "Could not save your channel."
      );
    } finally {
      setChannelSaving(false);
    }
  }

  async function uploadChannelImage(kind, file) {
    if (!token || !channelProfile?.isOwner || !file || channelImageBusy) return;
    setChannelImageBusy(kind);
    setChannelError("");
    setChannelNotice("");
    try {
      const formData = new FormData();
      formData.append("image", file);
      const data = await requestApi(
        `/channels/${channelProfile.userId}/images/${kind}`,
        {
          method: "POST",
          headers: { Authorization: "Bearer " + token },
          body: formData
        }
      );
      setChannelProfile(data.profile);
      setChannelNotice(kind === "profile"
        ? "Profile picture updated."
        : "Channel banner updated.");
    } catch (error) {
      setChannelError(
        error instanceof Error ? error.message : "Could not upload this image."
      );
    } finally {
      setChannelImageBusy("");
    }
  }

  async function shareVideo(video) {
    const url = getVideoFileUrl(video.id);
    try {
      if (navigator.share) {
        await navigator.share({ title: video.title, text: video.description, url });
        setPlayerNotice("Video shared.");
      } else if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        setPlayerNotice("Video link copied.");
      } else {
        setPlayerNotice("Copy this video link: " + url);
      }
    } catch (error) {
      if (error.name !== "AbortError") {
        setPlayerNotice("Could not share video. Copy this link: " + url);
      }
    }
  }

  async function submitVideoComment(event, parentCommentId = null) {
    event.preventDefault();
    if (!watchVideo) return;
    if (!token) {
      setCommentsError("Log in to comment on videos.");
      return;
    }

    const content = commentDraft.trim();
    if (!content || content.length > 1000) {
      setCommentsError("Comment must contain between 1 and 1000 characters.");
      return;
    }

    setCommentActionBusy(true);
    setCommentsError("");
    try {
      if (editingComment) {
        await requestApi(`/comments/${editingComment.id}`, {
          method: "PUT",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({ content })
        });
      } else {
        await requestApi(`/videos/${watchVideo.id}/comments`, {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            "Content-Type": "application/json"
          },
          body: JSON.stringify({
            content,
            ...(parentCommentId ? { parentCommentId } : {})
          })
        });
      }
      setCommentDraft("");
      setEditingComment(null);
      setReplyingToComment(null);
      setCommentsReload(value => value + 1);
    } catch (error) {
      setCommentsError(
        error instanceof Error ? error.message : "Could not save your comment."
      );
    } finally {
      setCommentActionBusy(false);
    }
  }

  async function deleteVideoComment(comment) {
    if (!window.confirm("Remove this comment?")) return;
    if (!token) {
      setCommentsError("Log in to manage comments.");
      return;
    }
    setCommentActionBusy(true);
    setCommentsError("");
    try {
      await requestApi(`/comments/${comment.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer " + token }
      });
      setCommentsReload(value => value + 1);
    } catch (error) {
      setCommentsError(
        error instanceof Error ? error.message : "Could not remove this comment."
      );
    } finally {
      setCommentActionBusy(false);
    }
  }

  async function toggleCommentLike(comment) {
    if (!token) {
      setCommentsError("Log in to like comments.");
      return;
    }
    if (commentActionBusy) return;
    setCommentActionBusy(true);
    setCommentsError("");
    try {
      const data = await requestApi(`/comments/${comment.id}/like`, {
        method: "POST",
        headers: { Authorization: "Bearer " + token }
      });
      setVideoComments(current => current.map(item =>
        item.id === comment.id
          ? { ...item, is_liked: data.liked, likes: data.likes }
          : item
      ));
    } catch (error) {
      setCommentsError(
        error instanceof Error ? error.message : "Could not update comment like."
      );
    } finally {
      setCommentActionBusy(false);
    }
  }

  async function markNotificationRead(notificationId) {
    const current = notifications.find(item => item.id === notificationId);
    if (current?.is_read) return;
    const data = await requestApi(`/notifications/${notificationId}/read`, {
      method: "PATCH",
      headers: { Authorization: "Bearer " + token }
    });
    setNotifications(items => items.map(item =>
      item.id === notificationId ? { ...item, is_read: 1 } : item
    ));
    setNotificationsUnreadCount(Number(data.unreadCount) || 0);
  }

  async function markAllNotificationsRead() {
    setNotificationsError("");
    try {
      const data = await requestApi("/notifications/mark-all-read", {
        method: "POST",
        headers: { Authorization: "Bearer " + token }
      });
      setNotifications(items => items.map(item => ({ ...item, is_read: 1 })));
      setNotificationsUnreadCount(Number(data.unreadCount) || 0);
    } catch (error) {
      setNotificationsError(
        error instanceof Error ? error.message : "Could not mark notifications as read."
      );
    }
  }

  async function openNotification(notification) {
    setNotificationsError("");
    setNotificationsOpen(false);
    try {
      await markNotificationRead(notification.id);
      if (notification.type === "new_subscriber") {
        setActiveNav("Creator Studio");
        setShowUpload(true);
        return;
      }
      let video = [...publicVideos, ...shortVideos].find(
        item => item.id === notification.video_id
      );
      if (!video) {
        const [publicData, shortsData] = await Promise.all([
          requestApi("/videos/public", {
            headers: { Authorization: "Bearer " + token }
          }),
          requestApi("/videos/shorts", {
            headers: { Authorization: "Bearer " + token }
          })
        ]);
        const publicList = Array.isArray(publicData.videos) ? publicData.videos : [];
        const shortsList = Array.isArray(shortsData.videos) ? shortsData.videos : [];
        setPublicVideos(publicList);
        setShortVideos(shortsList);
        video = [...publicList, ...shortsList].find(
          item => item.id === notification.video_id
        );
      }
      if (!video) {
        setNotificationsError("The related video is no longer available.");
        return;
      }
      setHighlightedCommentId(notification.comment_id || null);
      setWatchVideo(video);
    } catch (error) {
      setNotificationsError(
        error instanceof Error ? error.message : "Could not open this notification."
      );
    }
  }

  async function reviewVideo(videoId, action) {
    const reason = (reviewReasons[videoId] || "").trim();
    if (action === "reject" && (reason.length < 3 || reason.length > 500)) {
      setAdminVideosError("Rejection reason must be 3 to 500 characters.");
      return;
    }

    async function changeAdminUserStatus(account, status) {
      if (status === "suspended" && account.role === "admin") {
        setAdminUsersError("Administrator accounts cannot be suspended.");
        return;
      }

      const action = status === "suspended" ? "suspend" : "reactivate";
      const confirmed = window.confirm(
        `${action === "suspend" ? "Suspend" : "Reactivate"} ` +
        `${account.username} (ID ${account.id})?`
      );
      if (!confirmed) {
        return;
      }

      setUpdatingAdminUserId(account.id);
      setAdminUsersError("");
      setAdminUsersNotice("");

      try {
        const data = await requestApi(`/admin/users/${account.id}/${action}`, {
          method: "POST",
          headers: { Authorization: "Bearer " + token }
        });

        setAdminUsersNotice(data.message || "Account status updated.");
        setAdminUsersReload(value => value + 1);
      } catch (error) {
        setAdminUsersError(
          error instanceof Error ? error.message : "Could not update this account."
        );
      } finally {
        setUpdatingAdminUserId(null);
      }
    }

    setReviewingVideo(`${videoId}:${action}`);
    setAdminVideosError("");
    setAdminNotice("");

    try {
      const data = await requestApi(
        `/admin/videos/${videoId}/${action}`,
        {
          method: "POST",
          headers: {
            Authorization: "Bearer " + token,
            ...(action === "reject" && {
              "Content-Type": "application/json"
            })
          },
          ...(action === "reject" && {
            body: JSON.stringify({ reason })
          })
        }
      );

      setAdminNotice(data.message || "Review saved.");
      setReviewReasons(current => ({ ...current, [videoId]: "" }));
      setAdminVideosReload(value => value + 1);
      setCreatorVideosReload(value => value + 1);
    } catch (error) {
      setAdminVideosError(
        error instanceof Error ? error.message : "Could not save this review."
      );
    } finally {
      setReviewingVideo(null);
    }
  }

  async function copyUnlistedLink(sharePath) {
    const apiOrigin = new URL(API, window.location.origin).origin;
    const shareUrl = new URL(sharePath, apiOrigin).toString();

    try {
      await navigator.clipboard.writeText(shareUrl);
      setCreatorNotice("Unlisted video link copied.");
    } catch {
      setCreatorNotice("Copy this unlisted link: " + shareUrl);
    }
  }

  async function handleAuth(e) {
    e.preventDefault();
    setAuthMessage("");
    setAuthLoading(true);

    try {
      const endpoint = isSignup ? "/signup" : "/login";

      const body = isSignup
        ? { name, email, password }
        : { email, password };

      const data = await requestApi(endpoint, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body)
      });

      if (isSignup) {
        setPassword("");
        setAuthMessage(data.message);
        return;
      }

      localStorage.setItem("mytubeToken", data.token);
      localStorage.setItem("mytubeUser", JSON.stringify(data.user));

      setSession({ token: data.token, user: data.user });
      setAuthMessage(data.message || "Welcome to MyTube!");
    } catch (error) {
      setAuthMessage(
        error instanceof Error ? error.message : "Server connection failed"
      );
    } finally {
      setAuthLoading(false);
    }
  }

  function logout() {
    localStorage.removeItem("mytubeToken");
    localStorage.removeItem("mytubeUser");
    setSession({ token: "", user: null });
    setShowUpload(false);
    setAuthMessage("");
  }

  function closeCreatorStudio() {
    setShowUpload(false);
    setEditingVideo(null);
    if (activeNav === "Creator Studio") {
      setActiveNav("Home");
    }
  }

  function startEditingVideo(video) {
    setEditingVideo({
      id: video.id,
      title: video.title,
      description: video.description || "",
      category: video.category,
      visibility: video.visibility,
      uploadType: video.upload_type
    });
  }

  async function saveVideoEdit(e) {
    e.preventDefault();
    if (!editingVideo) return;

    try {
      const data = await requestApi(`/videos/${editingVideo.id}`, {
        method: "PUT",
        headers: {
          Authorization: "Bearer " + token,
          "Content-Type": "application/json"
        },
        body: JSON.stringify(editingVideo)
      });
      setCreatorNotice(data.message || "Video updated.");
      setEditingVideo(null);
      setCreatorVideosReload(value => value + 1);
    } catch (error) {
      setCreatorNotice(
        error instanceof Error ? error.message : "Could not edit this video."
      );
    }
  }

  async function deleteCreatorVideo(video) {
    if (!window.confirm(`Delete "${video.title}"? This cannot be undone.`)) return;

    try {
      const data = await requestApi(`/videos/${video.id}`, {
        method: "DELETE",
        headers: { Authorization: "Bearer " + token }
      });
      setCreatorNotice(data.message || "Video deleted.");
      setCreatorVideosReload(value => value + 1);
    } catch (error) {
      setCreatorNotice(
        error instanceof Error ? error.message : "Could not delete this video."
      );
    }
  }

  async function createVideoThumbnail(file) {
    const objectUrl = URL.createObjectURL(file);
    const video = document.createElement("video");

    video.muted = true;
    video.playsInline = true;
    video.preload = "metadata";
    video.src = objectUrl;

    try {
      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Thumbnail timeout")), 15000);

        video.onloadedmetadata = () => {
          clearTimeout(timeout);
          resolve();
        };

        video.onerror = () => {
          clearTimeout(timeout);
          reject(new Error("Could not read video"));
        };
      });

      if (!Number.isFinite(video.duration) || video.duration <= 0) {
        throw new Error("Invalid video duration");
      }

      const seekTime = Math.min(1, video.duration / 2);

      await new Promise((resolve, reject) => {
        const timeout = setTimeout(() => reject(new Error("Video seek timeout")), 10000);

        video.onseeked = () => {
          clearTimeout(timeout);
          resolve();
        };

        video.onerror = () => {
          clearTimeout(timeout);
          reject(new Error("Video seek failed"));
        };

        video.currentTime = seekTime;
      });

      const maxWidth = 1280;
      const scale = Math.min(1, maxWidth / video.videoWidth);
      const canvas = document.createElement("canvas");

      canvas.width = Math.max(1, Math.round(video.videoWidth * scale));
      canvas.height = Math.max(1, Math.round(video.videoHeight * scale));

      const context = canvas.getContext("2d");
      if (!context) throw new Error("Canvas unavailable");

      context.drawImage(video, 0, 0, canvas.width, canvas.height);

      return await new Promise((resolve, reject) => {
        canvas.toBlob(
          blob => blob ? resolve(blob) : reject(new Error("Thumbnail creation failed")),
          "image/jpeg",
          0.85
        );
      });
    } finally {
      video.pause();
      video.removeAttribute("src");
      video.load();
      URL.revokeObjectURL(objectUrl);
    }
  }
  async function handleVideoUpload(e) {
    e.preventDefault();
    setUploadMessage("");

    if (!videoFile) {
      setUploadMessage("Please select a video file.");
      return;
    }

    if (videoFile.size > 100 * 1024 * 1024) {
      setUploadMessage("Video size must be under 100 MB.");
      return;
    }

    const selectedVideoFile = videoFile;
    const selectedThumbnailFile = thumbnailFile;
    let thumbnailBlob = selectedThumbnailFile;

    setUploading(true);

    try {
      if (!thumbnailBlob) {
        try {
          thumbnailBlob = await createVideoThumbnail(selectedVideoFile);
        } catch (thumbnailError) {
          console.warn("Thumbnail generation skipped:", thumbnailError);
        }
      }

      const formData = new FormData();

      formData.append("video", selectedVideoFile);
      formData.append("title", videoTitle);
      formData.append("description", videoDescription);
      formData.append("category", videoCategory);
      formData.append("visibility", videoVisibility);
      formData.append("uploadType", uploadType);

      if (videoDurationSeconds !== null) {
        formData.append("durationSeconds", String(videoDurationSeconds));
      }

      const data = await requestApi("/videos/upload", {
        method: "POST",
        headers: {
          Authorization: "Bearer " + token
        },
        body: formData
      });

      let finalMessage = data.message || "Video uploaded successfully!";

      if (thumbnailBlob && data.videoId) {
        try {
          const thumbnailData = new FormData();
          thumbnailData.append("thumbnail", thumbnailBlob, selectedThumbnailFile?.name || "thumbnail.jpg");

          await requestApi(`/videos/${data.videoId}/thumbnail`, {
            method: "POST",
            headers: {
              Authorization: "Bearer " + token
            },
            body: thumbnailData
          });
        } catch (thumbnailError) {
          console.warn("Thumbnail upload skipped:", thumbnailError);
          finalMessage += " Video uploaded, but its thumbnail could not be saved.";
        }
      } else {
        finalMessage += " Video uploaded without a custom thumbnail.";
      }

      setUploadMessage(finalMessage);

      setVideoTitle("");
      setVideoDescription("");
      setVideoFile(null);
      setThumbnailFile(null);
      setVideoDurationSeconds(null);
      setUploadType("Regular Video");
      setCreatorVideosReload(value => value + 1);
    } catch (error) {
      if (error && error.status === 401) {
        logout();
        setAuthMessage("Your session expired. Please login again.");
      } else {
        setUploadMessage(
          error instanceof Error ? error.message : "Upload failed"
        );
      }
    } finally {
      setUploading(false);
    }
  }
  const filteredVideos = publicVideos.filter((video) => {
    const matchesCategory =
      activeCategory === "All" ||
      video.category === activeCategory;

    return matchesCategory;
  });
  const watchRecommendations = watchVideo
    ? (watchVideo.upload_type === "Short Video" ? shortVideos : publicVideos)
      .filter(video => video.id !== watchVideo.id)
      .slice(0, 6)
    : [];
  const topLevelVideoComments = videoComments.filter(
    comment => comment.parent_comment_id === null
  );

  const filteredAdminUsers = adminUsers.filter(account => {
    const searchTerm = adminUserSearch.trim().toLowerCase();
    const matchesSearch = !searchTerm ||
      String(account.id).includes(searchTerm) ||
      account.username.toLowerCase().includes(searchTerm) ||
      account.email.toLowerCase().includes(searchTerm);
    const matchesRole =
      adminUserRoleFilter === "all" || account.role === adminUserRoleFilter;

    return matchesSearch && matchesRole;
  });

  const navigation = token ? [
    { name: "Home", icon: Home },
    { name: "Explore", icon: Compass },
    { name: "Shorts", icon: Clapperboard },
    { name: "Notifications", icon: Bell },
    ...(user?.role === "admin"
      ? [{ name: "Admin Dashboard", icon: ShieldCheck }]
      : []),
    { name: "Subscriptions", icon: Users },
    { name: "Library", icon: Bookmark },
    { name: "History", icon: History },
    { name: "Watch Later", icon: Clock3 }
  ] : [
    { name: "Home", icon: Home },
    { name: "Explore", icon: Compass }
  ];

  const themeClass = darkMode ? "dark" : "light";

  // LOGIN AND SIGNUP
  if (!token && activeNav !== "Search") {
    return (
      <div className={`auth-page ${themeClass}`}>
        <header className="auth-header">
          <div className="brand">
            <div className="brand-icon">
              <Play size={23} fill="currentColor" />
            </div>
            <span>MyTube</span>
          </div>

          <form className="search-box auth-search-box" ref={searchBoxRef} onSubmit={handleSearchSubmit}>
            <Search size={18} />
            <input
              type="search"
              placeholder="Search videos and channels..."
              value={search}
              onFocus={() => setSearchDropdownOpen(true)}
              onChange={event => {
                setSearch(event.target.value);
                setSearchDropdownOpen(true);
                setSearchSuggestionIndex(-1);
              }}
              onKeyDown={event => {
                const suggestionCount = searchSuggestions.videos.length + searchSuggestions.channels.length;
                if (event.key === "ArrowDown" && suggestionCount > 0) {
                  event.preventDefault();
                  setSearchSuggestionIndex(index => (index + 1) % suggestionCount);
                } else if (event.key === "ArrowUp" && suggestionCount > 0) {
                  event.preventDefault();
                  setSearchSuggestionIndex(index => (index <= 0 ? suggestionCount - 1 : index - 1));
                } else if (event.key === "Escape") {
                  setSearchDropdownOpen(false);
                  setSearchSuggestionIndex(-1);
                }
              }}
              aria-label="Search videos and channels"
              aria-autocomplete="list"
              aria-expanded={searchDropdownOpen}
            />
            {search && (
              <button type="button" className="search-clear-button" aria-label="Clear search" onClick={() => setSearch("")}>
                <X size={15} />
              </button>
            )}
            <button type="submit" className="search-submit-button" aria-label="Search">
              <Search size={17} />
            </button>
            {searchDropdownOpen && (
              <div className="search-suggestions-dropdown" role="listbox" aria-label="Search suggestions">
                {searchSuggestionError && <p className="search-suggestion-message" role="alert">{searchSuggestionError}</p>}
                {searchSuggestions.videos.map((video, index) => (
                  <button type="button" role="option" aria-selected={searchSuggestionIndex === index} className={`search-suggestion ${searchSuggestionIndex === index ? "selected" : ""}`} key={`guest-video-${video.id}`} onMouseDown={event => event.preventDefault()} onClick={() => selectSearchSuggestion({ ...video, kind: "video" })}>
                    <span className="search-suggestion-icon"><Video size={16} /></span>
                    <span><strong>{video.title}</strong><small>{video.channel_name} · Video</small></span>
                  </button>
                ))}
                {searchSuggestions.channels.map((channel, index) => (
                  <button type="button" role="option" aria-selected={searchSuggestionIndex === searchSuggestions.videos.length + index} className={`search-suggestion ${searchSuggestionIndex === searchSuggestions.videos.length + index ? "selected" : ""}`} key={`guest-channel-${channel.user_id}`} onMouseDown={event => event.preventDefault()} onClick={() => selectSearchSuggestion({ ...channel, kind: "channel" })}>
                    <span className="search-suggestion-icon"><Users size={16} /></span>
                    <span><strong>{channel.channel_name}</strong><small>@{channel.username} · Channel</small></span>
                  </button>
                ))}
                {searchSuggestions.videos.length === 0 && searchSuggestions.channels.length === 0 && searchHistory.length > 0 && (
                  <>
                    <div className="search-suggestion-heading"><span>Recent searches</span><button type="button" onMouseDown={event => event.preventDefault()} onClick={clearSearchHistory}>Clear all</button></div>
                    {searchHistory.slice(0, 5).map((item, index) => {
                      const query = typeof item === "string" ? item : item.query;
                      return <button type="button" className="search-suggestion" key={`guest-history-${index}`} onMouseDown={event => event.preventDefault()} onClick={() => runSearch(query)}><History size={15} /><strong>{query}</strong></button>;
                    })}
                  </>
                )}
              </div>
            )}
          </form>

          <button
            className="theme-button"
            onClick={() => applyThemePreference(darkMode ? "light" : "dark")}
          >
            {darkMode ? <Sun /> : <Moon />}
          </button>
        </header>

        {searchError && (
          <p className="search-error auth-search-error" role="alert">{searchError}</p>
        )}

        <main className="auth-main">
          <section className="auth-intro">
            <div className="eyebrow">
              <Sparkles size={16} /> YOUR VIDEO UNIVERSE
            </div>

            <h1>
              Discover.
              <br />
              Create.
              <br />
              <span>Connect.</span>
            </h1>

            <p>
              Welcome to MyTube — a new world of videos,
              creativity and community.
            </p>

            <div className="auth-feature">
              <Play size={19} />
              <div>
                <strong>Watch your way</strong>
                <p>Discover videos made for you.</p>
              </div>
            </div>

            <div className="auth-feature">
              <UploadCloud size={19} />
              <div>
                <strong>Become a creator</strong>
                <p>Share your creativity with everyone.</p>
              </div>
            </div>
          </section>

          <section className="auth-card">
            <h2>{isSignup ? "Create your account" : "Welcome back!"}</h2>

            <p className="muted">
              {isSignup
                ? "Join the MyTube community."
                : "Sign in to continue to MyTube."}
            </p>

            <div className="auth-tabs">
              <button
                className={!isSignup ? "selected" : ""}
                onClick={() => {
                  setIsSignup(false);
                  setAuthMessage("");
                }}
              >
                Login
              </button>

              <button
                className={isSignup ? "selected" : ""}
                onClick={() => {
                  setIsSignup(true);
                  setAuthMessage("");
                }}
              >
                Sign Up
              </button>
            </div>

            <form onSubmit={handleAuth}>
              {isSignup && (
                <label>
                  Full Name
                  <input
                    type="text"
                    placeholder="Enter your name"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    minLength={2}
                    maxLength={50}
                    required
                  />
                </label>
              )}

              <label>
                Email Address
                <input
                  type="email"
                  placeholder="Enter your email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  required
                />
              </label>

              <label>
                Password
                <input
                  type="password"
                  placeholder="Enter your password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  minLength={10}
                  required
                />
              </label>

              {authMessage && (
                <p className="form-message">{authMessage}</p>
              )}

              <button
                className="primary-button"
                type="submit"
                disabled={authLoading}
              >
                {authLoading
                  ? "Please wait..."
                  : isSignup
                  ? "Create MyTube Account"
                  : "Login to MyTube"}
              </button>
            </form>

            <p className="switch-text">
              {isSignup ? "Already have an account?" : "New to MyTube?"}
              <button
                onClick={() => {
                  setIsSignup(!isSignup);
                  setAuthMessage("");
                }}
              >
                {isSignup ? "Login" : "Create Account"}
              </button>
            </p>

            <p className="small-note">
              By continuing, you agree to use MyTube responsibly.
            </p>
          </section>
        </main>
      </div>
    );
  }

  // UPLOAD STUDIO
  if (showUpload) {
    return (
      <div className={`upload-page ${darkMode ? "dark" : "light"}`}>
        <header className="studio-header">
          <div className="brand">
            <div className="brand-icon">
              <Play size={22} fill="currentColor" />
            </div>
            <span>MyTube Studio</span>
          </div>

          <button
            className="icon-button"
            onClick={closeCreatorStudio}
          >
            <X size={23} />
          </button>
        </header>

        <main className="studio-content">
          <div className="studio-heading">
            <div>
              <span className="eyebrow">CREATOR STUDIO</span>
              <h1>Upload a video</h1>
              <p>Share your creativity with the MyTube community.</p>
            </div>
          </div>

          <CreatorMonetizationPanel requestApi={requestApi} token={token} />

          <section className="creator-analytics-dashboard" aria-label="Creator analytics dashboard">
            <header className="analytics-dashboard-heading">
              <div>
                <span className="eyebrow">PERFORMANCE OVERVIEW</span>
                <h2>Channel analytics</h2>
                <p>Understand how your videos and audience grow over time.</p>
              </div>
              <button
                type="button"
                className="analytics-refresh-button"
                disabled={creatorAnalyticsLoading}
                onClick={() => setCreatorAnalyticsFilters(current => ({ ...current }))}
              >
                {creatorAnalyticsLoading ? "Refreshing..." : "Refresh"}
              </button>
            </header>

            <AnalyticsFilterPanel
              value={creatorAnalyticsDraft}
              onChange={setCreatorAnalyticsDraft}
              onApply={() => setCreatorAnalyticsFilters({ ...creatorAnalyticsDraft })}
              onPreset={days => {
                const next = getAnalyticsRange(
                  days,
                  creatorAnalyticsDraft.granularity
                );
                setCreatorAnalyticsDraft(next);
                setCreatorAnalyticsFilters(next);
              }}
              loading={creatorAnalyticsLoading}
            />
            {creatorAnalyticsError && (
              <p className="analytics-error" role="alert">{creatorAnalyticsError}</p>
            )}
            {creatorAnalyticsLoading && !creatorAnalytics && (
              <p className="analytics-empty" role="status">Loading channel analytics...</p>
            )}
            {creatorAnalytics && (
              <>
                <div className="analytics-total-grid">
                  {[
                    ["Total views", creatorAnalytics.totals.views],
                    ["Subscribers", creatorAnalytics.totals.subscribers],
                    ["Total likes", creatorAnalytics.totals.likes],
                    ["Comments", creatorAnalytics.totals.comments]
                  ].map(([label, value]) => (
                    <article className="analytics-total-card" key={label}>
                      <span>{label}</span>
                      <strong>{Number(value).toLocaleString()}</strong>
                      <small>Lifetime total</small>
                    </article>
                  ))}
                </div>

                <section className="analytics-period-section">
                  <header>
                    <div>
                      <h3>Selected period</h3>
                      <p>{creatorAnalytics.dateRange.startDate} – {creatorAnalytics.dateRange.endDate}</p>
                    </div>
                    <span>{creatorAnalytics.totals.videoCount.toLocaleString()} total videos</span>
                  </header>
                  <div className="analytics-period-grid">
                    <article><span>Views</span><strong>{creatorAnalytics.period.views.toLocaleString()}</strong></article>
                    <article><span>Likes</span><strong>{creatorAnalytics.period.likes.toLocaleString()}</strong></article>
                    <article><span>Comments</span><strong>{creatorAnalytics.period.comments.toLocaleString()}</strong></article>
                    <article><span>Subscriber growth</span><strong>{creatorAnalytics.period.subscriberGrowth > 0 ? "+" : ""}{creatorAnalytics.period.subscriberGrowth.toLocaleString()}</strong></article>
                  </div>
                </section>

                <div className="analytics-chart-grid">
                  <AnalyticsLineChart
                    title="Views"
                    series={creatorAnalytics.series}
                    metric="views"
                    color="#895eff"
                    granularity={creatorAnalytics.granularity}
                  />
                  <AnalyticsLineChart
                    title="Net subscriber growth"
                    series={creatorAnalytics.series}
                    metric="subscriberGrowth"
                    color="#25b8c8"
                    granularity={creatorAnalytics.granularity}
                  />
                </div>

                <section className="analytics-type-section">
                  <header><h3>Videos and Shorts</h3><span>Lifetime performance</span></header>
                  <div className="analytics-type-grid">
                    {[
                      ["Regular videos", creatorAnalytics.byType.regular],
                      ["Shorts", creatorAnalytics.byType.shorts]
                    ].map(([label, summary]) => (
                      <article key={label}>
                        <h4>{label}</h4>
                        <p>{summary.videoCount.toLocaleString()} videos</p>
                        <div>
                          <span>{summary.views.toLocaleString()} lifetime views</span>
                          <span>{summary.likes.toLocaleString()} lifetime likes</span>
                          <span>{summary.comments.toLocaleString()} lifetime comments</span>
                          <span>{summary.periodViews.toLocaleString()} range views</span>
                        </div>
                      </article>
                    ))}
                  </div>
                </section>

                <div className="analytics-lists-grid">
                  <section className="analytics-list-panel">
                    <header><h3>Top performing videos</h3><span>By views in selected range</span></header>
                    {creatorAnalytics.topVideos.length === 0 ? (
                      <p className="analytics-empty">No video views in this date range.</p>
                    ) : creatorAnalytics.topVideos.map((video, index) => (
                      <article className="analytics-video-row" key={video.id}>
                        <span className="analytics-rank">{index + 1}</span>
                        <div><strong>{video.title}</strong><small>{video.uploadType === "Short Video" ? "Short" : "Video"} · {video.status}</small></div>
                        <strong>{video.periodViews.toLocaleString()} views</strong>
                      </article>
                    ))}
                  </section>
                  <section className="analytics-list-panel">
                    <header><h3>Recent performance</h3><span>Latest uploads</span></header>
                    {creatorAnalytics.recentVideos.length === 0 ? (
                      <p className="analytics-empty">Upload a video to see its performance here.</p>
                    ) : creatorAnalytics.recentVideos.map(video => (
                      <article className="analytics-video-row" key={video.id}>
                        <span className="analytics-type-dot">{video.uploadType === "Short Video" ? "S" : "V"}</span>
                        <div><strong>{video.title}</strong><small>{new Date(video.createdAt + "Z").toLocaleDateString()} · {video.status}</small></div>
                        <strong>{video.periodViews.toLocaleString()} range views</strong>
                      </article>
                    ))}
                  </section>
                </div>

                <section className="analytics-video-performance">
                  <header>
                    <div><h3>Video performance</h3><p>Lifetime totals and selected date range.</p></div>
                    <span>{creatorAnalytics.videos.length} videos</span>
                  </header>
                  {creatorAnalytics.videos.length === 0 ? (
                    <p className="analytics-empty">Your uploaded videos will appear here.</p>
                  ) : (
                    <div className="analytics-table-wrap">
                      <table>
                        <thead>
                          <tr><th>Video</th><th>Type</th><th>Status</th><th>Views</th><th>Likes</th><th>Comments</th><th>Range views</th></tr>
                        </thead>
                        <tbody>
                          {creatorAnalytics.videos.map(video => (
                            <tr key={video.id}>
                              <td>{video.title}</td>
                              <td>{video.uploadType === "Short Video" ? "Short" : "Video"}</td>
                              <td>{video.status}</td>
                              <td>{video.views.toLocaleString()}</td>
                              <td>{video.likes.toLocaleString()}</td>
                              <td>{video.comments.toLocaleString()}</td>
                              <td>{video.periodViews.toLocaleString()}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  )}
                  <p className="analytics-data-note">{creatorAnalytics.subscriberHistoryNote}</p>
                </section>
              </>
            )}
          </section>

          <form className="studio-grid" onSubmit={handleVideoUpload}>
            <section className="studio-form">

              <label>
                Video Title
                <input
                  type="text"
                  placeholder="Add a title for your video"
                  value={videoTitle}
                  onChange={(e) => setVideoTitle(e.target.value)}
                  minLength={3}
                  maxLength={100}
                  required
                />
              </label>

              <label>
                Description
                <textarea
                  placeholder="Tell viewers about your video..."
                  rows={6}
                  value={videoDescription}
                  onChange={(e) => setVideoDescription(e.target.value)}
                  maxLength={2000}
                />
              </label>

          {/* NEW VIDEO TYPE OPTION */}
<div className="form-group">
  <label htmlFor="uploadType">Video Type</label>

  <select
    id="uploadType"
    value={uploadType}
    onChange={(e) => setUploadType(e.target.value)}
  >
    <option value="Regular Video">Regular Video</option>
    <option value="Short Video">Short Video</option>
  </select>
</div>

{uploadType === "Short Video" && (
  <p className="muted">
    Short Video selected. A vertical video is recommended.
  </p>
)}

              <label>
                Category
                <select
                  value={videoCategory}
                  onChange={(e) => setVideoCategory(e.target.value)}
                >
                  {categories.filter(c => c !== "All").map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>

              <label>
                Visibility
                <select
                  value={videoVisibility}
                  onChange={(e) => setVideoVisibility(e.target.value)}
                >
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                  <option value="unlisted">Unlisted</option>
                </select>
              </label>

            </section>

            <section className="studio-file">
              <h3>
                {uploadType === "Short Video"
                  ? "Short Video File"
                  : "Video File"}
              </h3>

              <label className="file-area">
                <UploadCloud size={42} />

                <strong>
                  {videoFile ? videoFile.name : "Select your video"}
                </strong>

                <span>
                  Choose a video from your computer
                </span>

                <input
                  type="file"
                  accept="video/mp4,video/webm,video/ogg,video/quicktime"
                  onChange={(e) => {
                    setUploadMessage("");
                    setVideoFile(e.target.files?.[0] || null);
                  }}
                  required
                />
              </label>

                            <label className="file-area">
                <UploadCloud size={36} />
                <strong>
                  {thumbnailFile ? thumbnailFile.name : "Choose Custom Thumbnail"}
                </strong>
                <span>Optional · JPG, PNG or WebP · Maximum 2 MB</span>
                <input
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  onChange={(e) => {
                    const selected = e.target.files?.[0] || null;
                    setUploadMessage("");

                    if (selected && selected.size > 2 * 1024 * 1024) {
                      setThumbnailFile(null);
                      e.target.value = "";
                      setUploadMessage("Thumbnail must be under 2 MB.");
                      return;
                    }

                    if (selected && !["image/jpeg", "image/png", "image/webp"].includes(selected.type)) {
                      setThumbnailFile(null);
                      e.target.value = "";
                      setUploadMessage("Choose a JPG, PNG or WebP image.");
                      return;
                    }

                    setThumbnailFile(selected);
                  }}
                />
              </label>

              <p className="muted">
                Maximum file size: 100 MB
              </p>

              {uploadMessage && (
                <p className="form-message">{uploadMessage}</p>
              )}

              <div className="studio-actions">
                <button
                  type="button"
                  className="icon-button"
                  onClick={closeCreatorStudio}
                >
                  Cancel
                </button>

                <button
                  type="submit"
                  className="primary-button"
                  disabled={uploading}
                >
                  {uploading ? "Uploading..." : "Upload Video"}
                </button>
              </div>
            </section>
          </form>

          {editingVideo && (
            <form className="studio-edit-form" onSubmit={saveVideoEdit}>
              <div className="studio-videos-heading">
                <div>
                  <span className="eyebrow">EDIT VIDEO</span>
                  <h2>Update and resubmit</h2>
                </div>
              </div>
              <label>
                Title
                <input
                  value={editingVideo.title}
                  onChange={e => setEditingVideo(current => ({ ...current, title: e.target.value }))}
                  minLength={3}
                  maxLength={100}
                  required
                />
              </label>
              <label>
                Description
                <textarea
                  rows={4}
                  value={editingVideo.description}
                  onChange={e => setEditingVideo(current => ({ ...current, description: e.target.value }))}
                  maxLength={2000}
                />
              </label>
              <label>
                Category
                <select
                  value={editingVideo.category}
                  onChange={e => setEditingVideo(current => ({ ...current, category: e.target.value }))}
                >
                  {categories.filter(c => c !== "All").map(c => (
                    <option key={c} value={c}>{c}</option>
                  ))}
                </select>
              </label>
              <label>
                Type
                <select
                  value={editingVideo.uploadType}
                  onChange={e => setEditingVideo(current => ({ ...current, uploadType: e.target.value }))}
                >
                  <option value="Regular Video">Regular Video</option>
                  <option value="Short Video">Short Video</option>
                </select>
              </label>
              <label>
                Visibility
                <select
                  value={editingVideo.visibility}
                  onChange={e => setEditingVideo(current => ({ ...current, visibility: e.target.value }))}
                >
                  <option value="public">Public</option>
                  <option value="private">Private</option>
                  <option value="unlisted">Unlisted</option>
                </select>
              </label>
              <div className="studio-actions">
                <button type="button" className="icon-button" onClick={() => setEditingVideo(null)}>
                  Cancel
                </button>
                <button type="submit" className="primary-button">Save changes</button>
              </div>
            </form>
          )}

          <section className="studio-videos">
            <div className="studio-videos-heading">
              <div>
                <span className="eyebrow">CREATOR STUDIO</span>
                <h2>Your video approvals</h2>
              </div>
              {creatorNotice && (
                <p className="studio-notice" role="status">{creatorNotice}</p>
              )}
            </div>

            {creatorVideosLoading && (
              <p className="studio-list-state">Loading your videos...</p>
            )}
            {creatorVideosError && (
              <p className="studio-list-state studio-list-error" role="alert">
                {creatorVideosError}
              </p>
            )}
            {!creatorVideosLoading && !creatorVideosError && creatorVideos.length === 0 && (
              <p className="studio-list-state">You have not uploaded any videos yet.</p>
            )}

            <div className="studio-video-list">
              {creatorVideos.map(video => (
                <article className="studio-video-row" key={video.id}>
                  <div className="studio-video-details">
                    <h3>{video.title}</h3>
                    <p>
                      {video.category} · {video.upload_type} · {video.visibility}
                    </p>
                    <span className={`approval-status status-${video.status}`}>
                      {video.status === "approved"
                        ? "Approved"
                        : video.status === "rejected"
                        ? "Rejected"
                        : "Pending review"}
                    </span>
                    {video.status === "rejected" && video.rejection_reason && (
                      <p className="rejection-reason">
                        Reason: {video.rejection_reason}
                      </p>
                    )}
                  </div>
                  <div className="studio-video-actions">
                    {video.status === "approved" &&
                      (video.visibility === "public" ||
                        (video.visibility === "unlisted" && video.share_url)) && (
                        <button
                          type="button"
                          className="edit-video-button"
                          onClick={() => { setShowUpload(false); setWatchVideo(video); }}
                        >
                          Preview
                        </button>
                      )}
                    {video.share_url && (
                      <button
                        type="button"
                        className="share-link-button"
                        onClick={() => copyUnlistedLink(video.share_url)}
                      >
                        Copy link
                      </button>
                    )}
                    <button
                      type="button"
                      className="edit-video-button"
                      onClick={() => startEditingVideo(video)}
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      className="delete-video-button"
                      onClick={() => deleteCreatorVideo(video)}
                    >
                      Delete
                    </button>
                  </div>
                </article>
              ))}
            </div>
          </section>
        </main>
      </div>
    );
  }

  // MAIN MYTUBE HOME
  return (
    <div className={`app-shell ${themeClass}`}>
      <header className="topbar">
        <div className="top-left">
          <button
            className="icon-button"
            onClick={() => setSidebarOpen(!sidebarOpen)}
          >
            <Menu size={23} />
          </button>

          <div className="brand">
            <div className="brand-icon">
              <Play size={21} fill="currentColor" />
            </div>
            <span>MyTube</span>
          </div>
        </div>

        <form className="search-box" ref={searchBoxRef} onSubmit={handleSearchSubmit}>
          <Search size={19} />
          <input
            type="search"
            placeholder="Search videos and channels..."
            value={search}
            onFocus={() => setSearchDropdownOpen(true)}
            onChange={event => {
              setSearch(event.target.value);
              setSearchDropdownOpen(true);
              setSearchSuggestionIndex(-1);
            }}
            onKeyDown={event => {
              const suggestionCount = searchSuggestions.videos.length + searchSuggestions.channels.length;
              if (event.key === "ArrowDown" && suggestionCount > 0) {
                event.preventDefault();
                setSearchSuggestionIndex(index => (index + 1) % suggestionCount);
              } else if (event.key === "ArrowUp" && suggestionCount > 0) {
                event.preventDefault();
                setSearchSuggestionIndex(index => (index <= 0 ? suggestionCount - 1 : index - 1));
              } else if (event.key === "Escape") {
                setSearchDropdownOpen(false);
                setSearchSuggestionIndex(-1);
              }
            }}
            aria-label="Search videos and channels"
            aria-autocomplete="list"
            aria-expanded={searchDropdownOpen}
            aria-controls="search-suggestions"
          />
          {search && (
            <button type="button" className="search-clear-button" aria-label="Clear search" onClick={() => {
              setSearch("");
              setSearchDropdownOpen(true);
              setSearchSuggestionIndex(-1);
            }}>
              <X size={16} />
            </button>
          )}
          <button type="submit" className="search-submit-button" aria-label="Search" disabled={searchLoading}>
            {searchLoading ? <span className="search-spinner" /> : <Search size={18} />}
          </button>
          {searchDropdownOpen && (
            <div className="search-suggestions-dropdown" id="search-suggestions" role="listbox" aria-label="Search suggestions">
              {searchSuggestionError && <p className="search-suggestion-message" role="alert">{searchSuggestionError}</p>}
              {search.length >= 2 && !searchSuggestionError && searchSuggestions.videos.length === 0 && searchSuggestions.channels.length === 0 && (
                <p className="search-suggestion-message" role="status">No matching suggestions.</p>
              )}
              {searchSuggestions.videos.map((video, index) => (
                <button
                  type="button"
                  role="option"
                  aria-selected={searchSuggestionIndex === index}
                  className={`search-suggestion ${searchSuggestionIndex === index ? "selected" : ""}`}
                  key={`video-${video.id}`}
                  onMouseDown={event => event.preventDefault()}
                  onClick={() => selectSearchSuggestion({ ...video, kind: "video" })}
                >
                  <span className="search-suggestion-icon"><Video size={16} /></span>
                  <span><strong>{video.title}</strong><small>{video.channel_name} · Video</small></span>
                </button>
              ))}
              {searchSuggestions.channels.map((channel, index) => {
                const suggestionIndex = searchSuggestions.videos.length + index;
                return (
                  <button
                    type="button"
                    role="option"
                    aria-selected={searchSuggestionIndex === suggestionIndex}
                    className={`search-suggestion ${searchSuggestionIndex === suggestionIndex ? "selected" : ""}`}
                    key={`channel-${channel.user_id}`}
                    onMouseDown={event => event.preventDefault()}
                    onClick={() => selectSearchSuggestion({ ...channel, kind: "channel" })}
                  >
                    <span className="search-suggestion-icon"><Users size={16} /></span>
                    <span><strong>{channel.channel_name}</strong><small>@{channel.username} · Channel</small></span>
                  </button>
                );
              })}
              {searchSuggestions.videos.length === 0 && searchSuggestions.channels.length === 0 && searchHistory.length > 0 && (
                <>
                  <div className="search-suggestion-heading">
                    <span>Recent searches</span>
                    <button type="button" onMouseDown={event => event.preventDefault()} onClick={clearSearchHistory}>Clear all</button>
                  </div>
                  {searchHistory.slice(0, 5).map((item, index) => {
                    const query = typeof item === "string" ? item : item.query;
                    return (
                      <div className="search-suggestion-history" key={`${query}-${index}`}>
                        <button type="button" onMouseDown={event => event.preventDefault()} onClick={() => runSearch(query)}>
                          <History size={15} />{query}
                        </button>
                        <button type="button" aria-label={`Delete ${query} from search history`} onMouseDown={event => event.preventDefault()} onClick={() => deleteSearchHistoryItem(item)}>
                          <X size={14} />
                        </button>
                      </div>
                    );
                  })}
                </>
              )}
            </div>
          )}
        </form>

        <div className="top-actions">
          <button
            className="theme-button"
            onClick={() => applyThemePreference(darkMode ? "light" : "dark")}
            title="Change theme"
          >
            {darkMode ? <Sun size={20} /> : <Moon size={20} />}
          </button>

          {token && <div className="notification-menu" ref={notificationsMenuRef}>
            <button
              type="button"
              className="icon-button notification-bell"
              title="Notifications"
              aria-label={`Notifications${notificationsUnreadCount ? `, ${notificationsUnreadCount} unread` : ""}`}
              aria-expanded={notificationsOpen}
              onClick={() => {
                setNotificationsOpen(value => !value);
                setNotificationsReload(value => value + 1);
              }}
            >
              <Bell size={21} />
              {notificationsUnreadCount > 0 && (
                <span className="notification-badge">
                  {notificationsUnreadCount > 99 ? "99+" : notificationsUnreadCount}
                </span>
              )}
            </button>
            {notificationsOpen && (
              <section className="notification-dropdown" aria-label="Recent notifications">
                <header className="notification-dropdown-header">
                  <div>
                    <h2>Notifications</h2>
                    <span>{notificationsUnreadCount} unread</span>
                  </div>
                  <button
                    type="button"
                    disabled={notificationsUnreadCount === 0}
                    onClick={markAllNotificationsRead}
                  >
                    Mark all read
                  </button>
                </header>
                {notificationsError && <p className="notification-error" role="alert">{notificationsError}</p>}
                {notificationsLoading && notifications.length === 0 && (
                  <p className="notification-empty" role="status">Loading notifications...</p>
                )}
                {!notificationsLoading && notifications.length === 0 && (
                  <p className="notification-empty">You’re all caught up.</p>
                )}
                <div className="notification-list">
                  {notifications.slice(0, 7).map(item => {
                    const ItemIcon = item.type === "new_subscriber"
                      ? Users
                      : item.type.includes("comment")
                        ? MessageCircle
                        : ThumbsUp;
                    return (
                      <article
                        className={`notification-item ${item.is_read ? "" : "unread"}`}
                        key={item.id}
                      >
                        <button
                          type="button"
                          className="notification-open"
                          onClick={() => openNotification(item)}
                        >
                          <span className={`notification-icon notification-${item.type}`}>
                            <ItemIcon size={17} />
                          </span>
                          <span className="notification-copy">
                            <span><strong>{item.actor_name}</strong> {getNotificationDescription(item.type)}</span>
                            <small>{item.video_title || (item.type === "new_subscriber" ? "Your channel" : "MyTube")} · {new Date(item.created_at + "Z").toLocaleString()}</small>
                          </span>
                        </button>
                        {!item.is_read && (
                          <button
                            type="button"
                            className="notification-mark-read"
                            aria-label="Mark notification as read"
                            onClick={() => markNotificationRead(item.id).catch(error => (
                              setNotificationsError(error.message)
                            ))}
                          >
                            <span />
                          </button>
                        )}
                      </article>
                    );
                  })}
                </div>
                <button
                  type="button"
                  className="notification-view-all"
                  onClick={() => {
                    setActiveNav("Notifications");
                    setNotificationsOpen(false);
                  }}
                >
                  View all notifications
                </button>
              </section>
            )}
          </div>}

          {token ? <button
            className="create-button"
            onClick={() => {
              setUploadMessage("");
              setShowUpload(true);
            }}
          >
            <Plus size={20} />
            Create
          </button> : (
            <button type="button" className="create-button sign-in-button" onClick={() => setActiveNav("Home")}>
              Sign in
            </button>
          )}

          {token && (
            <button
              type="button"
              className="profile-button"
              title="Account"
              aria-label="Open account channel"
              onClick={() => (user?.id ? openChannelProfile(user.id) : setActiveNav("Settings"))}
            >
              <UserCircle size={25} />
            </button>
          )}
        </div>
      </header>

      <div className="main-layout">
        <aside className={`sidebar ${sidebarOpen ? "sidebar-open" : ""}`}>
          <nav>
            {navigation.map((item) => {
              const Icon = item.icon;

              return (
                <button
                  key={item.name}
                  className={`nav-item ${
                    activeNav === item.name ? "active" : ""
                  }`}
                  onClick={() => {
                    setActiveNav(item.name);
                    setSidebarOpen(false);
                  }}
                >
                  <Icon size={21} />
                  <span>{item.name}</span>
                </button>
              );
            })}
          </nav>

          {token && <>
          <div className="sidebar-divider" />

          <p className="sidebar-label">YOUR CHANNEL</p>

          <div className="account-mini">
            <UserCircle size={27} />
            <div>
              <strong>{user?.name || "My Channel"}</strong>
              <span>MyTube Creator</span>
            </div>
          </div>

          <button
            className="nav-item"
            onClick={() => setShowUpload(true)}
          >
            <UploadCloud size={21} />
            <span>Upload Video</span>
          </button>

          <button
            className="nav-item"
            onClick={() => openChannelProfile(user.id)}
          >
            <Users size={21} />
            <span>My Channel</span>
          </button>

          <button
            className="nav-item"
            onClick={() => {
              setActiveNav("Creator Studio");
              setShowUpload(true);
            }}
          >
            <MonitorPlay size={21} />
            <span>Creator Studio</span>
          </button>

          <div className="sidebar-divider" />

          <button
            className="nav-item"
            onClick={() => setActiveNav("Settings")}
          >
            <Settings size={21} />
            <span>Settings</span>
          </button>

          <button className="logout-button" onClick={logout}>
            <LogOut size={19} />
            Logout
          </button>
          </>}

          <div className="footer">
            <p>About · Help · Privacy</p>
            <p>© 2026 MyTube</p>
          </div>
        </aside>

        <main className="content">
          {playerNotice && !watchVideo && (
            <p className="player-global-notice" role="status">{playerNotice}</p>
          )}
          {activeNav === "Admin Dashboard" && user?.role === "admin" ? (
            <section className="admin-dashboard">
              <header className="admin-dashboard-header">
                <div>
                  <span className="eyebrow">
                    <ShieldCheck size={15} /> ADMIN REVIEW
                  </span>
                  <h1>Video approval</h1>
                  <p>Review videos before they appear in public feeds.</p>
                </div>
                <button
                  type="button"
                  className="shorts-refresh"
                  onClick={() => setAdminVideosReload(value => value + 1)}
                  disabled={adminVideosLoading}
                >
                  {adminVideosLoading ? "Refreshing..." : "Refresh"}
                </button>
              </header>

              <AdminMonetizationPanel requestApi={requestApi} token={token} />

              <section className="admin-analytics-panel" aria-label="All creator analytics">
                <header className="analytics-dashboard-heading">
                  <div>
                    <span className="eyebrow">PLATFORM OVERVIEW</span>
                    <h2>Creator analytics</h2>
                    <p>Aggregate performance across all creator accounts.</p>
                  </div>
                  <button
                    type="button"
                    className="analytics-refresh-button"
                    disabled={adminAnalyticsLoading}
                    onClick={() => setAdminAnalyticsFilters(current => ({ ...current }))}
                  >
                    {adminAnalyticsLoading ? "Refreshing..." : "Refresh"}
                  </button>
                </header>
                <AnalyticsFilterPanel
                  value={adminAnalyticsDraft}
                  onChange={setAdminAnalyticsDraft}
                  onApply={() => setAdminAnalyticsFilters({ ...adminAnalyticsDraft })}
                  onPreset={days => {
                    const next = getAnalyticsRange(
                      days,
                      adminAnalyticsDraft.granularity
                    );
                    setAdminAnalyticsDraft(next);
                    setAdminAnalyticsFilters(next);
                  }}
                  loading={adminAnalyticsLoading}
                />
                {adminAnalyticsError && (
                  <p className="analytics-error" role="alert">{adminAnalyticsError}</p>
                )}
                {adminAnalyticsLoading && !adminAnalytics && (
                  <p className="analytics-empty" role="status">Loading creator analytics...</p>
                )}
                {adminAnalytics && (
                  <>
                    <div className="analytics-total-grid">
                      {[
                        ["Creators", adminAnalytics.totals.creatorCount],
                        ["Videos", adminAnalytics.totals.videoCount],
                        ["Views", adminAnalytics.totals.views],
                        ["Subscribers", adminAnalytics.totals.subscribers],
                        ["Likes", adminAnalytics.totals.likes],
                        ["Comments", adminAnalytics.totals.comments]
                      ].map(([label, value]) => (
                        <article className="analytics-total-card" key={label}>
                          <span>{label}</span>
                          <strong>{Number(value).toLocaleString()}</strong>
                          <small>All creators</small>
                        </article>
                      ))}
                    </div>
                    <div className="analytics-period-grid admin-analytics-period">
                      <article><span>Range views</span><strong>{adminAnalytics.period.views.toLocaleString()}</strong></article>
                      <article><span>Range subscriber growth</span><strong>{adminAnalytics.period.subscriberGrowth > 0 ? "+" : ""}{adminAnalytics.period.subscriberGrowth.toLocaleString()}</strong></article>
                      <article><span>Range likes</span><strong>{adminAnalytics.period.likes.toLocaleString()}</strong></article>
                      <article><span>Range comments</span><strong>{adminAnalytics.period.comments.toLocaleString()}</strong></article>
                    </div>
                    <div className="analytics-chart-grid">
                      <AnalyticsLineChart
                        title="Creator views"
                        series={adminAnalytics.series}
                        metric="views"
                        color="#895eff"
                        granularity={adminAnalytics.granularity}
                      />
                      <AnalyticsLineChart
                        title="Net subscriber growth"
                        series={adminAnalytics.series}
                        metric="subscriberGrowth"
                        color="#25b8c8"
                        granularity={adminAnalytics.granularity}
                      />
                    </div>
                    <section className="analytics-video-performance">
                      <header>
                        <div><h3>Creator overview</h3><p>Lifetime totals and selected-range performance.</p></div>
                        <span>{adminAnalytics.creators.length} creators</span>
                      </header>
                      <div className="analytics-table-wrap">
                        <table>
                          <thead>
                            <tr><th>Channel</th><th>Creator</th><th>Videos</th><th>Views</th><th>Subscribers</th><th>Likes</th><th>Comments</th><th>Range views</th><th>Range growth</th></tr>
                          </thead>
                          <tbody>
                            {adminAnalytics.creators.map(creator => (
                              <tr key={creator.userId}>
                                <td>{creator.channelName}</td>
                                <td>{creator.username}</td>
                                <td>{creator.videoCount.toLocaleString()}</td>
                                <td>{creator.views.toLocaleString()}</td>
                                <td>{creator.subscribers.toLocaleString()}</td>
                                <td>{creator.likes.toLocaleString()}</td>
                                <td>{creator.comments.toLocaleString()}</td>
                                <td>{creator.periodViews.toLocaleString()}</td>
                                <td>{creator.subscriberGrowth > 0 ? "+" : ""}{creator.subscriberGrowth.toLocaleString()}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </section>
                    <section className="analytics-list-panel admin-top-videos">
                      <header><h3>Top performing creator videos</h3><span>By views in selected range</span></header>
                      {adminAnalytics.topVideos.length === 0 ? (
                        <p className="analytics-empty">No video views in this date range.</p>
                      ) : adminAnalytics.topVideos.map(video => (
                        <article className="analytics-video-row" key={video.id}>
                          <span className="analytics-type-dot">{video.uploadType === "Short Video" ? "S" : "V"}</span>
                          <div>
                            <strong>{video.title}</strong>
                            <small>{video.channelName} · {video.username} · {video.status}</small>
                          </div>
                          <strong>{video.periodViews.toLocaleString()} views</strong>
                        </article>
                      ))}
                      <p className="analytics-data-note">{adminAnalytics.subscriberHistoryNote}</p>
                    </section>
                  </>
                )}
              </section>

              {adminNotice && (
                <p className="admin-notice" role="status">{adminNotice}</p>
              )}
              {adminVideosError && (
                <p className="admin-error" role="alert">{adminVideosError}</p>
              )}
              {adminVideosLoading && adminVideos.length === 0 && (
                <p className="admin-state" role="status">Loading pending videos...</p>
              )}
              {!adminVideosLoading && !adminVideosError && adminVideos.length === 0 && (
                <p className="admin-state">There are no videos waiting for review.</p>
              )}

              <div className="admin-review-list">
                {adminVideos.map(video => (
                  <article className="admin-review-card" key={video.id}>
                    <AuthenticatedVideo
                      videoId={video.id}
                      token={token}
                      className="admin-video-preview"
                    />
                    <div className="admin-video-details">
                      <span className="approval-status status-pending">Pending review</span>
                      <h2>{video.title}</h2>
                      <p>
                        By {video.creator_name} ({video.creator_email})
                      </p>
                      <p>
                        {video.category} · {video.upload_type} · {video.visibility}
                      </p>
                      {video.description && (
                        <p className="admin-video-description">{video.description}</p>
                      )}
                      <label>
                        Rejection reason
                        <textarea
                          value={reviewReasons[video.id] || ""}
                          onChange={event => setReviewReasons(current => ({
                            ...current,
                            [video.id]: event.target.value
                          }))}
                          placeholder="Required when rejecting (3–500 characters)"
                          maxLength={500}
                        />
                      </label>
                      <div className="admin-review-actions">
                        <button
                          type="button"
                          className="approve-video-button"
                          disabled={reviewingVideo !== null}
                          onClick={() => reviewVideo(video.id, "approve")}
                        >
                          {reviewingVideo === `${video.id}:approve`
                            ? "Approving..."
                            : "Approve"}
                        </button>
                        <button
                          type="button"
                          className="reject-video-button"
                          disabled={reviewingVideo !== null}
                          onClick={() => reviewVideo(video.id, "reject")}
                        >
                          {reviewingVideo === `${video.id}:reject`
                            ? "Rejecting..."
                            : "Reject"}
                        </button>
                      </div>
                    </div>
                  </article>
                ))}
              </div>

              <section className="admin-users-section" aria-labelledby="admin-users-title">
                <header className="admin-users-header">
                  <div>
                    <span className="eyebrow">ACCOUNT ACCESS</span>
                    <h2 id="admin-users-title">User management</h2>
                    <p>Search accounts and manage access without changing roles.</p>
                  </div>
                  <button
                    type="button"
                    className="shorts-refresh"
                    onClick={() => setAdminUsersReload(value => value + 1)}
                    disabled={adminUsersLoading}
                  >
                    {adminUsersLoading ? "Refreshing..." : "Refresh users"}
                  </button>
                </header>

                {adminUsersNotice && (
                  <p className="admin-notice" role="status">{adminUsersNotice}</p>
                )}
                {adminUsersError && (
                  <p className="admin-error" role="alert">{adminUsersError}</p>
                )}

                <div className="admin-users-filters">
                  <label>
                    Search users
                    <input
                      type="search"
                      value={adminUserSearch}
                      onChange={event => setAdminUserSearch(event.target.value)}
                      placeholder="Search ID, username, or email"
                    />
                  </label>
                  <label>
                    Filter by role
                    <select
                      value={adminUserRoleFilter}
                      onChange={event => setAdminUserRoleFilter(event.target.value)}
                    >
                      <option value="all">All roles</option>
                      <option value="admin">Admin</option>
                      <option value="creator">Creator</option>
                    </select>
                  </label>
                </div>

                {adminUsersLoading && adminUsers.length === 0 && (
                  <p className="admin-state" role="status">Loading users...</p>
                )}
                {!adminUsersLoading && !adminUsersError && filteredAdminUsers.length === 0 && (
                  <p className="admin-state">No users match these filters.</p>
                )}

                {filteredAdminUsers.length > 0 && (
                  <div className="admin-users-table-wrap">
                    <table className="admin-users-table">
                      <thead>
                        <tr>
                          <th scope="col">User ID</th>
                          <th scope="col">Username</th>
                          <th scope="col">Email</th>
                          <th scope="col">Role</th>
                          <th scope="col">Account status</th>
                          <th scope="col">Actions</th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredAdminUsers.map(account => (
                          <tr key={account.id}>
                            <td data-label="User ID">{account.id}</td>
                            <td data-label="Username">{account.username}</td>
                            <td data-label="Email">{account.email}</td>
                            <td data-label="Role">
                              <span className={`admin-role-badge role-${account.role}`}>
                                {account.role}
                              </span>
                            </td>
                            <td data-label="Account status">
                              <span className={`admin-user-status status-${account.status}`}>
                                {account.status}
                              </span>
                            </td>
                            <td data-label="Actions">
                              {account.role === "admin" && account.status === "active" ? (
                                <span className="admin-protected-label">Protected admin</span>
                              ) : (
                                <button
                                  type="button"
                                  className={
                                    account.status === "active"
                                      ? "suspend-user-button"
                                      : "reactivate-user-button"
                                  }
                                  disabled={updatingAdminUserId !== null}
                                  onClick={() => changeAdminUserStatus(
                                    account,
                                    account.status === "active" ? "suspended" : "active"
                                  )}
                                >
                                  {updatingAdminUserId === account.id
                                    ? "Updating..."
                                    : account.status === "active"
                                      ? "Suspend"
                                      : "Reactivate"}
                                </button>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </section>
            </section>
          ) : activeNav === "Settings" ? (
            <AccountSettings
              requestApi={requestApi}
              token={token}
              user={user}
              onThemeChange={applyThemePreference}
              onProfileUpdated={handleAccountProfileUpdated}
              onSessionUpdated={handleAccountSessionUpdated}
              onWatchVideo={setWatchVideo}
            />
          ) : activeNav === "Channel" ? (
            <section className="channel-profile-page">
              {channelLoading && !channelProfile && (
                <p className="channel-page-state" role="status">Loading channel...</p>
              )}
              {channelError && (
                <p className="channel-page-error" role="alert">{channelError}</p>
              )}
              {channelProfile && (
                <>
                  <header className="channel-profile-header">
                    <div className="channel-profile-banner">
                      {channelProfile.bannerImageUrl && (
                        <img
                          src={getChannelImageUrl(channelProfile.bannerImageUrl)}
                          alt=""
                          className="channel-banner-image"
                        />
                      )}
                      {channelProfile.isOwner && (
                        <label className="channel-image-control channel-banner-control">
                          {channelImageBusy === "banner" ? "Uploading..." : "Change banner"}
                          <input
                            type="file"
                            accept="image/png,image/jpeg,image/webp"
                            disabled={Boolean(channelImageBusy)}
                            onChange={event => {
                              const file = event.target.files?.[0];
                              if (file) uploadChannelImage("banner", file);
                              event.target.value = "";
                            }}
                          />
                        </label>
                      )}
                    </div>

                    <div className="channel-profile-identity">
                      <div className="channel-profile-avatar-wrap">
                        {channelProfile.profileImageUrl ? (
                          <img
                            src={getChannelImageUrl(channelProfile.profileImageUrl)}
                            alt={`${channelProfile.channelName} profile`}
                            className="channel-profile-avatar"
                          />
                        ) : (
                          <span className="channel-profile-avatar channel-avatar-fallback">
                            {channelProfile.channelName.charAt(0).toUpperCase()}
                          </span>
                        )}
                        {channelProfile.isOwner && (
                          <label className="channel-image-control channel-avatar-control">
                            {channelImageBusy === "profile" ? "Uploading..." : "Change photo"}
                            <input
                              type="file"
                              accept="image/png,image/jpeg,image/webp"
                              disabled={Boolean(channelImageBusy)}
                              onChange={event => {
                                const file = event.target.files?.[0];
                                if (file) uploadChannelImage("profile", file);
                                event.target.value = "";
                              }}
                            />
                          </label>
                        )}
                      </div>
                      <div className="channel-profile-details">
                        <span className="eyebrow">MYTUBE CHANNEL</span>
                        <h1>{channelProfile.channelName}</h1>
                        <p>
                          @{channelProfile.username} · {Number(channelProfile.subscribers).toLocaleString()} subscribers
                        </p>
                        <small>
                          Joined {new Date(channelProfile.createdAt + "Z").toLocaleDateString()}
                        </small>
                      </div>
                      <div className="channel-profile-actions">
                        {channelProfile.isOwner ? (
                          <button
                            type="button"
                            className="channel-edit-button"
                            onClick={() => {
                              setChannelError("");
                              setChannelEditMode(current => !current);
                            }}
                          >
                            {channelEditMode ? "Close editor" : "Edit channel"}
                          </button>
                        ) : (
                          <button
                            type="button"
                            className={channelProfile.isSubscribed ? "channel-subscribe-button subscribed" : "channel-subscribe-button"}
                            disabled={playerActionBusy}
                            onClick={() => toggleChannelSubscription({
                              user_id: channelProfile.userId
                            })}
                          >
                            {token
                              ? channelProfile.isSubscribed ? "Subscribed" : "Subscribe"
                              : "Sign in to subscribe"}
                          </button>
                        )}
                      </div>
                    </div>

                    {channelProfile.description && !channelEditMode && (
                      <p className="channel-profile-summary">{channelProfile.description}</p>
                    )}
                  </header>

                  {channelMonetization &&
                    (channelMonetization.plans.length > 0 || channelMonetization.support.enabled) && (
                      <section className="channel-monetization" aria-label="Membership and fan support">
                        <div className="channel-monetization-heading">
                          <div>
                            <span className="eyebrow">SUPPORT THIS CREATOR</span>
                            <h2>Membership & support</h2>
                          </div>
                          <span>Payments unavailable</span>
                        </div>
                        {channelMonetization.plans.map(plan => (
                          <article className="channel-membership-plan" key={plan.id}>
                            <div>
                              <h3>{plan.name}</h3>
                              <strong>
                                {(plan.monthlyPriceCents / 100).toLocaleString(undefined, {
                                  style: "currency",
                                  currency: plan.currency || "USD"
                                })}/month
                              </strong>
                            </div>
                            <ul>{plan.benefits.map(benefit => <li key={benefit}>{benefit}</li>)}</ul>
                            <button type="button" disabled title="Payment processing is not configured">
                              Join unavailable
                            </button>
                          </article>
                        ))}
                        {channelMonetization.support.enabled && (
                          <article className="channel-support-message">
                            <p>{channelMonetization.support.message || "Thank you for supporting this creator."}</p>
                            <button type="button" disabled title="Payment processing is not configured">
                              Support unavailable
                            </button>
                          </article>
                        )}
                        <p className="channel-payment-note">
                          Payment processing is not configured. No charge or paid membership can be created.
                        </p>
                      </section>
                    )}

                  {channelNotice && (
                    <p className="channel-page-notice" role="status">{channelNotice}</p>
                  )}
                  {channelEditMode && channelProfile.isOwner && (
                    <form className="channel-edit-form" onSubmit={saveChannelProfile}>
                      <label>
                        Channel name
                        <input
                          type="text"
                          maxLength={80}
                          value={channelForm.channelName}
                          onChange={event => setChannelForm(current => ({
                            ...current,
                            channelName: event.target.value
                          }))}
                          required
                        />
                      </label>
                      <label>
                        Description
                        <textarea
                          rows={5}
                          maxLength={2000}
                          value={channelForm.description}
                          onChange={event => setChannelForm(current => ({
                            ...current,
                            description: event.target.value
                          }))}
                        />
                      </label>
                      <div className="channel-social-edit-grid">
                        {socialLinkFields.map(([key, label]) => (
                          <label key={key}>
                            {label} URL
                            <input
                              type="url"
                              maxLength={500}
                              placeholder="https://"
                              value={channelForm.socialLinks[key] || ""}
                              onChange={event => setChannelForm(current => ({
                                ...current,
                                socialLinks: {
                                  ...current.socialLinks,
                                  [key]: event.target.value
                                }
                              }))}
                            />
                          </label>
                        ))}
                      </div>
                      <div className="channel-edit-actions">
                        <button type="submit" disabled={channelSaving}>
                          {channelSaving ? "Saving..." : "Save changes"}
                        </button>
                        <button
                          type="button"
                          className="channel-cancel-button"
                          onClick={() => {
                            setChannelForm({
                              channelName: channelProfile.channelName,
                              description: channelProfile.description,
                              socialLinks: { ...channelProfile.socialLinks }
                            });
                            setChannelEditMode(false);
                            setChannelError("");
                          }}
                        >
                          Cancel
                        </button>
                      </div>
                    </form>
                  )}

                  <nav className="channel-profile-tabs" aria-label="Channel sections">
                    {[
                      ["videos", "Videos"],
                      ["shorts", "Shorts"],
                      ["about", "About"]
                    ].map(([tab, label]) => (
                      <button
                        type="button"
                        key={tab}
                        className={channelTab === tab ? "active" : ""}
                        aria-current={channelTab === tab ? "page" : undefined}
                        onClick={() => {
                          setChannelTab(tab);
                          setChannelVideoPage(1);
                        }}
                      >
                        {label}
                      </button>
                    ))}
                  </nav>

                  {channelTab === "about" ? (
                    <section className="channel-about-panel">
                      <div>
                        <h2>About this channel</h2>
                        <p>{channelProfile.description || "This creator has not added a description yet."}</p>
                      </div>
                      <div>
                        <h3>Channel details</h3>
                        <p>Joined {new Date(channelProfile.createdAt + "Z").toLocaleDateString()}</p>
                        <p>{Number(channelProfile.subscribers).toLocaleString()} subscribers</p>
                      </div>
                      {Object.entries(channelProfile.socialLinks || {}).length > 0 && (
                        <div>
                          <h3>Links</h3>
                          <ul className="channel-social-links">
                            {socialLinkFields
                              .filter(([key]) => channelProfile.socialLinks[key])
                              .map(([key, label]) => (
                                <li key={key}>
                                  <a
                                    href={channelProfile.socialLinks[key]}
                                    target="_blank"
                                    rel="noreferrer"
                                  >
                                    {label}
                                  </a>
                                </li>
                              ))}
                          </ul>
                        </div>
                      )}
                    </section>
                  ) : (
                    <>
                      {channelLoading && (
                        <p className="channel-page-state" role="status">
                          Loading {channelTab === "shorts" ? "Shorts" : "videos"}...
                        </p>
                      )}
                      {!channelLoading && channelVideosResult?.videos?.length > 0 && (
                        <div className={`channel-video-grid ${channelTab === "shorts" ? "channel-shorts-grid" : ""}`}>
                          {channelVideosResult.videos.map(video => (
                            <article className="channel-video-card" key={video.id}>
                              <button
                                type="button"
                                className="channel-video-preview"
                                onClick={() => setWatchVideo(video)}
                                aria-label={`Watch ${video.title}`}
                              >
                                <video
                                  src={getVideoFileUrl(video.id)}
                                  poster={video.thumbnail_filename ? getVideoThumbnailUrl(video.id) : undefined}
                                  muted
                                  playsInline
                                  preload="metadata"
                                />
                                <span><Play size={18} fill="currentColor" /></span>
                              </button>
                              <div className="channel-video-copy">
                                <h2>
                                  <button type="button" onClick={() => setWatchVideo(video)}>
                                    {video.title}
                                  </button>
                                </h2>
                                <p>{Number(video.views || 0).toLocaleString()} views · {new Date(video.created_at + "Z").toLocaleDateString()}</p>
                              </div>
                            </article>
                          ))}
                        </div>
                      )}
                      {!channelLoading && !channelError && !channelVideosResult?.videos?.length && (
                        <p className="channel-page-state">
                          No public {channelTab === "shorts" ? "Shorts" : "videos"} yet.
                        </p>
                      )}
                      {channelVideosResult?.totalPages > 1 && (
                        <div className="channel-pagination">
                          <button
                            type="button"
                            disabled={channelVideoPage <= 1 || channelLoading}
                            onClick={() => setChannelVideoPage(page => page - 1)}
                          >
                            Previous
                          </button>
                          <span>Page {channelVideoPage} of {channelVideosResult.totalPages}</span>
                          <button
                            type="button"
                            disabled={channelVideoPage >= channelVideosResult.totalPages || channelLoading}
                            onClick={() => setChannelVideoPage(page => page + 1)}
                          >
                            Next
                          </button>
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </section>
          ) : activeNav === "Search" ? (
            <section className="search-results-page">
              <header className="search-results-header">
                <div>
                  <span className="eyebrow"><Search size={14} /> MYTUBE SEARCH</span>
                  <h1>Search results</h1>
                  <p>{searchResults ? `${searchResults.totalVideos} videos · ${searchResults.totalChannels} channels` : "Search approved public videos and channels."}</p>
                </div>
              </header>

              <form
                className="search-filter-panel"
                onSubmit={event => {
                  event.preventDefault();
                  runSearch(search);
                }}
              >
                <label>
                  Type
                  <select value={searchFilters.type} onChange={event => setSearchFilters(filters => ({ ...filters, type: event.target.value }))}>
                    <option value="all">All</option>
                    <option value="videos">Videos</option>
                    <option value="shorts">Shorts</option>
                    <option value="channels">Channels</option>
                  </select>
                </label>
                <label>
                  Category
                  <select value={searchFilters.category} onChange={event => setSearchFilters(filters => ({ ...filters, category: event.target.value }))}>
                    <option value="all">All categories</option>
                    {categories.slice(1).map(category => <option key={category} value={category}>{category}</option>)}
                  </select>
                </label>
                <label>
                  Upload date
                  <select value={searchFilters.date} onChange={event => setSearchFilters(filters => ({ ...filters, date: event.target.value }))}>
                    <option value="any">Any time</option>
                    <option value="today">Today</option>
                    <option value="week">This week</option>
                    <option value="month">This month</option>
                    <option value="year">This year</option>
                  </select>
                </label>
                <label>
                  Duration
                  <select value={searchFilters.duration} onChange={event => setSearchFilters(filters => ({ ...filters, duration: event.target.value }))}>
                    <option value="any">Any duration</option>
                    <option value="short">Under 4 minutes</option>
                    <option value="medium">4–20 minutes</option>
                    <option value="long">Over 20 minutes</option>
                  </select>
                </label>
                <label>
                  Sort by
                  <select value={searchFilters.sort} onChange={event => setSearchFilters(filters => ({ ...filters, sort: event.target.value }))}>
                    <option value="relevance">Relevance</option>
                    <option value="latest">Latest</option>
                    <option value="views">Most viewed</option>
                    <option value="likes">Most liked</option>
                  </select>
                </label>
                <button type="submit" className="search-apply-button" disabled={searchLoading}>
                  {searchLoading ? "Searching..." : "Apply filters"}
                </button>
              </form>

              {searchError && <p className="search-error" role="alert">{searchError}</p>}
              {searchHistoryError && <p className="search-error" role="alert">{searchHistoryError}</p>}
              {searchLoading && <p className="search-state" role="status">Searching MyTube...</p>}

              {searchHistory.length > 0 && (
                <section className="search-history-section" aria-label="Recent searches">
                  <header>
                    <h2>Recent searches</h2>
                    <button type="button" onClick={clearSearchHistory}>Clear all</button>
                  </header>
                  <div className="search-history-list">
                    {searchHistory.map((item, index) => {
                      const query = typeof item === "string" ? item : item.query;
                      return (
                        <div className="search-history-item" key={typeof item === "string" ? `${query}-${index}` : item.id}>
                          <button type="button" onClick={() => runSearch(query)}><History size={15} />{query}</button>
                          <button type="button" aria-label={`Delete ${query} from search history`} onClick={() => deleteSearchHistoryItem(item)}><X size={15} /></button>
                        </div>
                      );
                    })}
                  </div>
                </section>
              )}

              {!searchLoading && searchResults && (
                <>
                  {searchResults.channels.length > 0 && (
                    <section className="search-result-section">
                      <h2>Channels</h2>
                      <div className="search-channel-grid">
                        {searchResults.channels.map(channel => (
                          <button
                            type="button"
                            className="search-channel-card"
                            key={channel.user_id}
                            onClick={() => openChannelProfile(channel.user_id)}
                          >
                            <span className="search-channel-avatar">{(channel.channel_name || channel.username).charAt(0).toUpperCase()}</span>
                            <span className="search-channel-copy">
                              <strong>{channel.channel_name}</strong>
                              <small>@{channel.username}</small>
                              <small>{Number(channel.subscribers || 0).toLocaleString()} subscribers · {Number(channel.video_count || 0).toLocaleString()} matching videos</small>
                            </span>
                          </button>
                        ))}
                      </div>
                    </section>
                  )}
                  {searchResults.videos.length > 0 && (
                    <section className="search-result-section">
                      <h2>Videos</h2>
                      <div className="search-video-list">
                        {searchResults.videos.map(video => (
                          <article className="search-video-card" key={video.id}>
                            <button type="button" className={`search-video-preview ${video.upload_type === "Short Video" ? "is-short" : ""}`} onClick={() => setWatchVideo(video)} aria-label={`Watch ${video.title}`}>
                              <video src={getVideoFileUrl(video.id)} poster={video.thumbnail_filename ? getVideoThumbnailUrl(video.id) : undefined} muted playsInline preload="metadata" />
                              <span><Play size={19} fill="currentColor" /></span>
                            </button>
                            <div className="search-video-copy">
                              <button type="button" className="search-video-title" onClick={() => setWatchVideo(video)}>{video.title}</button>
                              <button
                                type="button"
                                className="search-video-channel"
                                onClick={() => openChannelProfile(video.user_id)}
                              >
                                {video.channel_name}
                              </button>
                              <p>{Number(video.views || 0).toLocaleString()} views · {Number(video.likes || 0).toLocaleString()} likes · {new Date(video.created_at).toLocaleDateString()}</p>
                              {video.description && <p className="search-video-description">{video.description}</p>}
                              <span className="search-video-category">{video.upload_type === "Short Video" ? "Short" : video.category}</span>
                            </div>
                          </article>
                        ))}
                      </div>
                    </section>
                  )}
                  {searchResults.totalVideos === 0 && searchResults.totalChannels === 0 && (
                    <div className="search-state search-no-results">
                      <Search size={30} />
                      <h2>No results found</h2>
                      <p>Try a different title, creator, or filter.</p>
                    </div>
                  )}
                  {searchResults.totalPages > 1 && (
                    <nav className="search-pagination" aria-label="Search result pages">
                      <button type="button" disabled={searchFilters.page <= 1} onClick={() => runSearch(search, { page: searchFilters.page - 1 })}>Previous</button>
                      <span>Page {searchFilters.page} of {searchResults.totalPages}</span>
                      <button type="button" disabled={searchFilters.page >= searchResults.totalPages} onClick={() => runSearch(search, { page: searchFilters.page + 1 })}>Next</button>
                    </nav>
                  )}
                </>
              )}
            </section>
          ) : activeNav === "Notifications" ? (
            <section className="notifications-page">
              <header className="notifications-page-header">
                <div>
                  <span className="eyebrow"><Bell size={14} /> YOUR ACTIVITY</span>
                  <h1>Notifications</h1>
                  <p>{notificationsUnreadCount} unread notifications</p>
                </div>
                <button
                  type="button"
                  className="notifications-mark-all"
                  disabled={notificationsUnreadCount === 0}
                  onClick={markAllNotificationsRead}
                >
                  Mark all as read
                </button>
              </header>
              {notificationsError && <p className="notification-error" role="alert">{notificationsError}</p>}
              {notificationsLoading && notifications.length === 0 && (
                <p className="notifications-page-empty" role="status">Loading notifications...</p>
              )}
              {!notificationsLoading && notifications.length === 0 && (
                <p className="notifications-page-empty">You’re all caught up. New activity will appear here.</p>
              )}
              <div className="notifications-page-list">
                {notifications.map(item => {
                  const ItemIcon = item.type === "new_subscriber"
                    ? Users
                    : item.type.includes("comment")
                      ? MessageCircle
                      : ThumbsUp;
                  return (
                    <article
                      className={`notification-page-item ${item.is_read ? "" : "unread"}`}
                      key={item.id}
                    >
                      <span className={`notification-icon notification-${item.type}`}>
                        <ItemIcon size={18} />
                      </span>
                      <button
                        type="button"
                        className="notification-page-open"
                        onClick={() => openNotification(item)}
                      >
                        <span className="notification-page-message">
                          <strong>{item.actor_name}</strong> {getNotificationDescription(item.type)}
                        </span>
                        <small>{item.video_title || (item.type === "new_subscriber" ? "Your channel" : "MyTube")} · {new Date(item.created_at + "Z").toLocaleString()}</small>
                      </button>
                      {!item.is_read && (
                        <button
                          type="button"
                          className="notification-page-mark-read"
                          onClick={() => markNotificationRead(item.id).catch(error => (
                            setNotificationsError(error.message)
                          ))}
                        >
                          Mark read
                        </button>
                      )}
                    </article>
                  );
                })}
              </div>
            </section>
          ) : activeNav === "Shorts" ? (
            <section className="shorts-page">
              <header className="shorts-header">
                <div>
                  <span className="eyebrow">
                    <Clapperboard size={15} /> VERTICAL VIDEO FEED
                  </span>
                  <h1>Shorts</h1>
                  <p>Discover quick videos from MyTube creators.</p>
                </div>
                <button
                  className="shorts-refresh"
                  type="button"
                  onClick={() => setShortsReload(value => value + 1)}
                  disabled={shortsLoading}
                >
                  {shortsLoading ? "Refreshing..." : "Refresh"}
                </button>
              </header>

              {shortsNotice && (
                <p className="shorts-notice" role="status">{shortsNotice}</p>
              )}

              {shortsError && (
                <div className="shorts-state shorts-error" role="alert">
                  <p>{shortsError}</p>
                  <button
                    className="shorts-refresh"
                    type="button"
                    onClick={() => setShortsReload(value => value + 1)}
                  >
                    Try again
                  </button>
                </div>
              )}

              {shortsLoading && shortVideos.length === 0 && !shortsError && (
                <div className="shorts-state" role="status">Loading Shorts...</div>
              )}

              {!shortsLoading && !shortsError && shortVideos.length === 0 && (
                <div className="shorts-state">
                  No approved public Shorts yet.
                </div>
              )}

              {shortVideos.length > 0 && (
                <div className="shorts-feed" aria-label="Short videos">
                  {shortVideos.map(video => {
                    const liked = Boolean(likedShorts[video.id]);
                    const subscribed = Boolean(subscribedChannels[video.user_id]);

                    return (
                      <article
                        className="short-video-card"
                        key={video.id}
                        id={`short-${video.id}`}
                      >
                        <video
                          className="short-video-player"
                          src={getVideoFileUrl(video.id)}
                          poster={video.thumbnail_filename ? getVideoThumbnailUrl(video.id) : undefined}
                          controls
                          loop
                          playsInline
                          preload="metadata"
                          onPlay={async () => {
                            if (shortsViewsRecordedRef.current.has(video.id)) return;

                            shortsViewsRecordedRef.current.add(video.id);

                            try {
                              await recordVideoView(video.id);
                            } catch (error) {
                              shortsViewsRecordedRef.current.delete(video.id);
                            }
                          }}
                          aria-label={video.title}
                        />

                        <div className="short-video-gradient">
                          <div className="short-video-copy">
                            <h2>{video.title}</h2>
                            <button
                              type="button"
                              className="short-channel-link"
                              onClick={() => openChannelProfile(video.user_id)}
                            >
                              {video.channel_name}
                            </button>
                            {video.description && <p>{video.description}</p>}
                          </div>
                        </div>

                        <div className="short-video-actions">
                          <button
                            type="button"
                            className={liked ? "short-action active" : "short-action"}
                            aria-label={liked ? "Unlike video" : "Like video"}
                            aria-pressed={liked}
                            onClick={() => toggleVideoLike(video)}
                          >
                            <ThumbsUp size={21} />
                            <span>{liked ? "Liked" : "Like"} · {Number(video.likes || 0).toLocaleString()}</span>
                          </button>
                          <button
                            type="button"
                            className="short-action"
                            aria-label="Open comments"
                            onClick={() => {
                              setCommentDraft("");
                              setWatchVideo(video);
                            }}
                          >
                            <MessageCircle size={21} />
                            <span>Comment · {Number(video.comment_count || 0).toLocaleString()}</span>
                          </button>
                          <button
                            type="button"
                            className="short-action"
                            aria-label="Share video"
                            onClick={() => shareVideo(video)}
                          >
                            <Share2 size={21} />
                            <span>Share</span>
                          </button>
                          <button
                            type="button"
                            className={subscribed ? "short-action active" : "short-action"}
                            aria-label={subscribed ? "Unsubscribe from channel" : "Subscribe to channel"}
                            aria-pressed={subscribed}
                            onClick={() => toggleChannelSubscription(video)}
                          >
                            <Users size={21} />
                            <span>{subscribed ? "Subscribed" : "Subscribe"} · {Number(video.subscribers || 0).toLocaleString()}</span>
                          </button>
                          <button
                            type="button"
                            className="short-action"
                            aria-label="Open full player"
                            onClick={() => setWatchVideo(video)}
                          >
                            <Play size={21} />
                            <span>Watch</span>
                          </button>
                        </div>

                      </article>
                    );
                  })}
                </div>
              )}
            </section>
          ) : (
            <>
          <section className="welcome-banner">
            <div>
              <span className="eyebrow">
                <Sparkles size={15} /> WELCOME TO MYTUBE
              </span>

              <h1>
                Hello, {user?.name || "Creator"}!
              </h1>

              <p>
                Discover amazing videos and explore your interests.
              </p>

              <button
                className="banner-play"
                onClick={() => setActiveNav("Explore")}
              >
                <Play size={17} fill="currentColor" />
                Explore Videos
              </button>
            </div>
          </section>

          <div className="section-heading">
            <div>
              <h2>
                {activeNav === "Home" ? "Recommended Videos" : activeNav}
              </h2>
              <p>Explore something new today.</p>
            </div>

            <button
              className="icon-button"
              onClick={() => setActiveCategory("All")}
              title="Show all categories"
            >
              <ChevronDown size={20} />
            </button>
          </div>

          <div className="category-row">
            {categories.map((category) => (
              <button
                key={category}
                className={`category ${
                  activeCategory === category ? "active" : ""
                }`}
                onClick={() => setActiveCategory(category)}
              >
                {category}
              </button>
            ))}
          </div>

          {publicVideosLoading && filteredVideos.length === 0 && (
            <div className="empty-state" role="status">Loading approved videos...</div>
          )}

          {publicVideosError && (
            <div className="empty-state feed-error" role="alert">
              <p>{publicVideosError}</p>
              <button
                type="button"
                className="shorts-refresh"
                onClick={() => setPublicVideosReload(value => value + 1)}
              >
                Try again
              </button>
            </div>
          )}

          {filteredVideos.length > 0 ? (
            <div className="video-grid">
              {filteredVideos.map(video => (
                <article className="video-card" key={video.id}>
                  <div className="thumbnail has-video">
                    <video
                      src={getVideoFileUrl(video.id)}
                      poster={video.thumbnail_filename ? getVideoThumbnailUrl(video.id) : undefined}
                      muted
                      playsInline
                      preload="metadata"
                      aria-label={video.title}
                    />
                    <button
                      type="button"
                      className="thumbnail-watch"
                      onClick={() => setWatchVideo(video)}
                      aria-label={`Watch ${video.title}`}
                    >
                      <Play size={22} fill="currentColor" />
                    </button>
                  </div>

                  <div className="video-info">
                    <button
                      type="button"
                      className="creator-avatar"
                      aria-label={`Open ${video.channel_name} channel`}
                      onClick={() => openChannelProfile(video.user_id)}
                    >
                      {video.channel_name.charAt(0)}
                    </button>

                    <div className="video-copy">
                      <h3>{video.title}</h3>
                    <button
                      type="button"
                      className="video-channel-link"
                      onClick={() => openChannelProfile(video.user_id)}
                    >
                      {video.channel_name}
                    </button>
                      <p>{Number(video.views || 0).toLocaleString()} views · {video.category} · {new Date(video.created_at).toLocaleDateString()}</p>
                    </div>
                  </div>

                  <div className="video-actions">
                    <button
                      type="button"
                      title={likedShorts[video.id] ? "Unlike" : "Like"}
                      aria-pressed={Boolean(likedShorts[video.id])}
                      onClick={() => toggleVideoLike(video)}
                    >
                      <ThumbsUp size={16} />
                      <span>{Number(video.likes || 0).toLocaleString()}</span>
                    </button>
                    <button
                      type="button"
                      title={subscribedChannels[video.user_id] ? "Unsubscribe" : "Subscribe"}
                      onClick={() => toggleChannelSubscription(video)}
                    >
                      <Users size={16} />
                      <span>{Number(video.subscribers || 0).toLocaleString()}</span>
                    </button>
                    <button
                      type="button"
                      title="View comments"
                      onClick={() => {
                        setCommentDraft("");
                        setWatchVideo(video);
                      }}
                    >
                      <MessageCircle size={16} />
                      <span>{Number(video.comment_count || 0).toLocaleString()}</span>
                    </button>
                    <button type="button" title="Share" onClick={() => shareVideo(video)}>
                      <Share2 size={16} />
                    </button>
                  </div>
                </article>
              ))}
            </div>
          ) : !publicVideosLoading && !publicVideosError ? (
            <div className="empty-state">
              <Search size={35} />
              <h3>
                {publicVideos.length > 0
                  ? "No videos found"
                  : "No approved public videos yet"}
              </h3>
              <p>
                {publicVideos.length > 0
                  ? "Try another search or category."
                  : "Approved public videos will appear here."}
              </p>
            </div>
          ) : null}
            </>
          )}
        </main>
      </div>
      {watchVideo && (
        <div
          className="watch-backdrop"
          onMouseDown={event => {
            if (event.target === event.currentTarget) setWatchVideo(null);
          }}
        >
          <section
            className={`watch-dialog ${watchVideo.upload_type === "Short Video" ? "is-short-watch" : ""}`}
            role="dialog"
            aria-modal="true"
            aria-labelledby="watch-video-title"
          >
            <header className="watch-dialog-header">
              <span className="watch-brand"><Play size={16} fill="currentColor" /> MyTube Player</span>
              <button type="button" className="watch-close" onClick={() => setWatchVideo(null)} aria-label="Close player">
                <X size={21} />
              </button>
            </header>
            <div className="watch-layout">
              <main className="watch-main">
                <VideoPlayer
                  key={watchVideo.id}
                  video={watchVideo}
                  onView={recordVideoView}
                  onWatchTime={token ? recordVideoWatchTime : undefined}
                  token={token}
                />
                <section className="watch-details">
                  <div className="watch-title-row">
                    <div>
                      <span className="watch-type">
                        {watchVideo.upload_type === "Short Video" ? "SHORT VIDEO" : "VIDEO"}
                      </span>
                      <h1 id="watch-video-title">{watchVideo.title}</h1>
                    </div>
                    {watchRecommendations[0] && (
                      <button
                        type="button"
                        className="watch-next-button"
                        onClick={() => {
                          setPlayerNotice("");
                          setWatchVideo(watchRecommendations[0]);
                        }}
                      >
                        Next video <SkipForward size={17} />
                      </button>
                    )}
                  </div>
                  <div className="watch-channel-row">
                    <div className="watch-channel-identity">
                      <span className="watch-channel-avatar">
                        {(watchVideo.channel_name || "C").charAt(0).toUpperCase()}
                      </span>
                      <div>
                        <button
                          type="button"
                          className="watch-channel-link"
                          onClick={() => openChannelProfile(watchVideo.user_id)}
                        >
                          {watchVideo.channel_name}
                        </button>
                        <span>{Number(watchVideo.subscribers || 0).toLocaleString()} subscribers</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className={subscribedChannels[watchVideo.user_id] ?? watchVideo.is_subscribed
                        ? "watch-subscribe subscribed"
                        : "watch-subscribe"}
                      disabled={playerActionBusy}
                      onClick={() => toggleChannelSubscription(watchVideo)}
                    >
                      {subscribedChannels[watchVideo.user_id] ?? watchVideo.is_subscribed
                        ? "Subscribed"
                        : "Subscribe"}
                    </button>
                  </div>
                  <div className="watch-actions">
                    <button
                      type="button"
                      className={likedShorts[watchVideo.id] ?? watchVideo.is_liked ? "watch-action active" : "watch-action"}
                      disabled={playerActionBusy}
                      aria-pressed={Boolean(likedShorts[watchVideo.id] ?? watchVideo.is_liked)}
                      onClick={() => toggleVideoLike(watchVideo)}
                    >
                      <ThumbsUp size={18} />
                      {Number(watchVideo.likes || 0).toLocaleString()} Like
                    </button>
                    <button type="button" className="watch-action" onClick={() => shareVideo(watchVideo)}>
                      <Share2 size={18} /> Share
                    </button>
                    <span className="watch-view-count">
                      {Number(watchVideo.views || 0).toLocaleString()} views
                    </span>
                  </div>
                  {watchVideo.description && (
                    <p className="watch-description">{watchVideo.description}</p>
                  )}
                  {playerNotice && <p className="watch-notice" role="status">{playerNotice}</p>}
                </section>
                <section className="watch-comments" aria-labelledby="comments-heading">
                  <header className="comments-heading-row">
                    <h2 id="comments-heading">Comments ({videoComments.length.toLocaleString()})</h2>
                    <label className="comments-sort">
                      <span>Sort by</span>
                      <select
                        value={commentSort}
                        onChange={event => setCommentSort(event.target.value)}
                        aria-label="Sort comments"
                      >
                        <option value="newest">Newest first</option>
                        <option value="oldest">Oldest first</option>
                      </select>
                    </label>
                  </header>
                  {commentsError && <p className="comments-error" role="alert">{commentsError}</p>}
                  {commentsLoading && <p className="comments-empty" role="status">Loading comments...</p>}
                  {!commentsLoading && videoComments.length === 0 && (
                    <p className="comments-empty">No comments yet. Start the conversation.</p>
                  )}
                  {token ? (
                    <form
                      className="comment-composer"
                      onSubmit={event => submitVideoComment(
                        event,
                        replyingToComment?.id || null
                      )}
                    >
                      {(replyingToComment || editingComment) && (
                        <div className="comment-composer-context">
                          <span>
                            {editingComment
                              ? "Editing your comment"
                              : `Replying to ${replyingToComment.author_name}`}
                          </span>
                          <button
                            type="button"
                            onClick={() => {
                              setReplyingToComment(null);
                              setEditingComment(null);
                              setCommentDraft("");
                            }}
                          >
                            Cancel
                          </button>
                        </div>
                      )}
                      <textarea
                        value={commentDraft}
                        onChange={event => setCommentDraft(event.target.value)}
                        placeholder={
                          replyingToComment
                            ? "Write a creator reply..."
                            : editingComment
                              ? "Edit your comment..."
                              : "Add a comment..."
                        }
                        maxLength={1000}
                        rows={3}
                        aria-label="Write a comment"
                        required
                      />
                      <div className="comment-composer-footer">
                        <span>{commentDraft.length}/1000</span>
                        <button
                          type="submit"
                          className="comment-submit"
                          disabled={commentActionBusy || !commentDraft.trim()}
                        >
                          {commentActionBusy
                            ? "Saving..."
                            : editingComment
                              ? "Save edit"
                              : replyingToComment
                                ? "Reply as creator"
                                : "Comment"}
                        </button>
                      </div>
                    </form>
                  ) : (
                    <p className="comments-empty">Log in to join the conversation.</p>
                  )}
                  {!commentsLoading && topLevelVideoComments.length > 0 && (
                    <div className="comments-list">
                      {topLevelVideoComments.map(comment => {
                        const replies = videoComments.filter(
                          reply => reply.parent_comment_id === comment.id
                        );
                        return (
                          <article
                            className={`comment-thread ${highlightedCommentId === comment.id ? "comment-highlighted" : ""}`}
                            id={`comment-${comment.id}`}
                            key={comment.id}
                          >
                            <div className="comment-row">
                              <span className="comment-avatar">
                                {(comment.author_name || "U").charAt(0).toUpperCase()}
                              </span>
                              <div className="comment-body">
                                <div className="comment-meta">
                                  <strong>{comment.author_name}</strong>
                                  {comment.user_id === watchVideo.user_id && (
                                    <span className="creator-comment-badge">Creator</span>
                                  )}
                                  <time dateTime={comment.created_at}>
                                    {new Date(comment.created_at + "Z").toLocaleString()}
                                  </time>
                                  {comment.updated_at !== comment.created_at && (
                                    <span className="comment-edited-label">edited</span>
                                  )}
                                </div>
                                <p className="comment-content">{comment.content}</p>
                                <div className="comment-actions">
                                  <button
                                    type="button"
                                    className={comment.is_liked ? "comment-like active" : "comment-like"}
                                    aria-pressed={Boolean(comment.is_liked)}
                                    disabled={commentActionBusy}
                                    onClick={() => toggleCommentLike(comment)}
                                  >
                                    <ThumbsUp size={14} /> {Number(comment.likes).toLocaleString()}
                                  </button>
                                  {comment.can_reply && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setEditingComment(null);
                                        setReplyingToComment(comment);
                                        setCommentDraft("");
                                      }}
                                    >
                                      Reply
                                    </button>
                                  )}
                                  {comment.can_edit && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        setReplyingToComment(null);
                                        setEditingComment(comment);
                                        setCommentDraft(comment.content);
                                      }}
                                    >
                                      Edit
                                    </button>
                                  )}
                                  {comment.can_delete && (
                                    <button
                                      type="button"
                                      disabled={commentActionBusy}
                                      onClick={() => deleteVideoComment(comment)}
                                    >
                                      Delete
                                    </button>
                                  )}
                                </div>
                              </div>
                            </div>
                            {replies.map(reply => (
                              <article
                                className={`comment-reply ${highlightedCommentId === reply.id ? "comment-highlighted" : ""}`}
                                id={`comment-${reply.id}`}
                                key={reply.id}
                              >
                                <span className="comment-avatar">
                                  {(reply.author_name || "U").charAt(0).toUpperCase()}
                                </span>
                                <div className="comment-body">
                                  <div className="comment-meta">
                                    <strong>{reply.author_name}</strong>
                                    <span className="creator-comment-badge">Creator reply</span>
                                    <time dateTime={reply.created_at}>
                                      {new Date(reply.created_at + "Z").toLocaleString()}
                                    </time>
                                  </div>
                                  <p className="comment-content">{reply.content}</p>
                                  <div className="comment-actions">
                                    <button
                                      type="button"
                                      className={reply.is_liked ? "comment-like active" : "comment-like"}
                                      aria-pressed={Boolean(reply.is_liked)}
                                      disabled={commentActionBusy}
                                      onClick={() => toggleCommentLike(reply)}
                                    >
                                      <ThumbsUp size={14} /> {Number(reply.likes).toLocaleString()}
                                    </button>
                                    {reply.can_edit && (
                                      <button
                                        type="button"
                                        onClick={() => {
                                          setReplyingToComment(null);
                                          setEditingComment(reply);
                                          setCommentDraft(reply.content);
                                        }}
                                      >
                                        Edit
                                      </button>
                                    )}
                                    {reply.can_delete && (
                                      <button
                                        type="button"
                                        disabled={commentActionBusy}
                                        onClick={() => deleteVideoComment(reply)}
                                      >
                                        Delete
                                      </button>
                                    )}
                                  </div>
                                </div>
                              </article>
                            ))}
                          </article>
                        );
                      })}
                    </div>
                  )}
                </section>
              </main>
              <aside className="watch-recommendations" aria-label="Recommended videos">
                <h2>Up next</h2>
                {watchRecommendations.length === 0 && (
                  <p className="watch-no-recommendations">No more videos to recommend.</p>
                )}
                {watchRecommendations.map(video => (
                  <button
                    type="button"
                    className="watch-recommendation"
                    key={video.id}
                    onClick={() => {
                      setPlayerNotice("");
                      setWatchVideo(video);
                    }}
                  >
                    <span className={`recommendation-thumb ${video.upload_type === "Short Video" ? "recommendation-thumb-short" : ""}`}>
                      <Play size={18} fill="currentColor" />
                    </span>
                    <span className="recommendation-copy">
                      <strong>{video.title}</strong>
                      <small>{video.channel_name}</small>
                      <small>{Number(video.views || 0).toLocaleString()} views · {video.upload_type}</small>
                    </span>
                  </button>
                ))}
              </aside>
            </div>
          </section>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);

