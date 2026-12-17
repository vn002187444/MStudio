"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import {
  apiBaseUrl,
  ARTICLE_TRANSITIONS,
  publishBaseUrl,
  type ArticleRow,
  type ArticleStatus,
  type KeysetCursor,
} from "../lib/cms";

const TOKEN_KEYS = ["mstudio_cms_token", "mstudio-cms-token"];

function readStoredToken(): string {
  try {
    for (const key of TOKEN_KEYS) {
      const val = window.localStorage.getItem(key);
      if (val) return val;
    }
    return "";
  } catch {
    return "";
  }
}

export function useCmsToken(): [string, (token: string) => void] {
  const [token, setTokenState] = useState("");
  useEffect(() => {
    setTokenState(readStoredToken());
  }, []);
  const setToken = useCallback((value: string) => {
    setTokenState(value);
    try {
      if (value) {
        window.localStorage.setItem("mstudio_cms_token", value);
        window.localStorage.setItem("mstudio-cms-token", value);
      } else {
        window.localStorage.removeItem("mstudio_cms_token");
        window.localStorage.removeItem("mstudio-cms-token");
      }
    } catch {}
  }, []);
  return [token, setToken];
}

export function TokenField({
  token,
  onChange,
}: {
  token: string;
  onChange: (token: string) => void;
}) {
  const [quickPin, setQuickPin] = useState("");
  const [pinError, setPinError] = useState("");

  const handleQuickPin = async () => {
    setPinError("Đăng nhập nhanh bằng PIN đã tắt vì lý do bảo mật. Vui lòng đăng nhập tại /login.");
  };

  if (token) {
    return (
      <div
        style={{
          display: "flex",
          alignItems: "center",
          justifyContent: "space-between",
          background: "rgba(34, 197, 94, 0.08)",
          border: "1px solid rgba(34, 197, 94, 0.3)",
          borderRadius: "12px",
          padding: "10px 16px",
          marginBottom: "16px",
        }}
      >
        <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
          <span style={{ color: "#16a34a", fontSize: "16px" }}>●</span>
          <span style={{ fontSize: "13px", fontWeight: 700, color: "var(--ink)" }}>
            Đã đăng nhập: Admin / Human Lead
          </span>
          <span style={{ fontSize: "11px", color: "var(--gray)", background: "var(--white)", padding: "2px 8px", borderRadius: "99px", border: "1px solid var(--border)" }}>
            Toàn quyền biên tập
          </span>
        </div>
        <button
          type="button"
          onClick={() => onChange("")}
          style={{
            background: "none",
            border: "none",
            color: "var(--breaking-red)",
            fontSize: "12px",
            fontWeight: 700,
            cursor: "pointer",
          }}
        >
          Đăng xuất
        </button>
      </div>
    );
  }

  return (
    <div
      style={{
        background: "var(--white)",
        border: "1px solid var(--border)",
        borderRadius: "12px",
        padding: "12px 16px",
        marginBottom: "16px",
        display: "flex",
        flexWrap: "wrap",
        alignItems: "center",
        justifyContent: "space-between",
        gap: "12px",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: "10px" }}>
        <span style={{ fontSize: "18px" }}>🔐</span>
        <div>
          <div style={{ fontSize: "13px", fontWeight: 700 }}>Đăng nhập nhanh quyền Admin bằng mã PIN</div>
          <div style={{ fontSize: "12px", color: "var(--gray)" }}>
            Nhập mã PIN bảo mật (9 chữ số) hoặc đăng nhập bằng tài khoản Email
          </div>
        </div>
      </div>
      <div style={{ display: "flex", alignItems: "center", gap: "8px" }}>
        <input
          type="password"
          maxLength={9}
          value={quickPin}
          onChange={(e) => {
            setQuickPin(e.target.value);
            setPinError("");
          }}
          placeholder="Mã PIN 9 số…"
          style={{
            width: "140px",
            padding: "8px 12px",
            borderRadius: "8px",
            border: "1px solid var(--border)",
            fontSize: "13px",
            letterSpacing: "0.1em",
            textAlign: "center",
          }}
        />
        <button
          type="button"
          onClick={handleQuickPin}
          className="btn-primary"
          style={{ minHeight: "36px", padding: "6px 14px", fontSize: "12px", borderRadius: "8px" }}
        >
          Xác thực PIN
        </button>
        <a
          href="/login"
          style={{
            color: "var(--ink)",
            fontSize: "12px",
            fontWeight: 600,
            textDecoration: "underline",
            marginLeft: "4px",
          }}
        >
          Đăng nhập Email
        </a>
      </div>
      {pinError && (
        <div style={{ width: "100%", color: "var(--breaking-red)", fontSize: "12px", margin: "4px 0 0" }}>
          {pinError}
        </div>
      )}
    </div>
  );
}

export async function authedFetch(
  url: string,
  token: string,
  init?: RequestInit,
): Promise<Response> {
  return fetch(url, {
    ...init,
    headers: {
      ...(init?.headers ?? {}),
      "content-type": "application/json",
      authorization: `Bearer ${token}`,
    },
  });
}

function useAction() {
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | undefined>(undefined);
  return { busy, message, setBusy, setMessage };
}

function ActionMessage({ message }: { message?: string }) {
  if (!message) return null;
  return (
    <p role={message.startsWith("Lỗi") ? "alert" : "status"} style={{ margin: "4px 0 0" }}>
      {message}
    </p>
  );
}

async function readError(response: Response): Promise<string> {
  try {
    const body = (await response.json()) as {
      error?: { code?: string; message?: string };
    };
    return body.error?.message ?? body.error?.code ?? `HTTP ${response.status}`;
  } catch {
    return `HTTP ${response.status}`;
  }
}

export interface ArticleQueuePage {
  rows: ArticleRow[];
  nextCursor?: KeysetCursor;
  error?: string;
}

export async function fetchArticlesByStatus(
  status: ArticleStatus,
  token: string,
): Promise<ArticleQueuePage> {
  if (!token) return { rows: [] };
  try {
    const response = await authedFetch(
      `${apiBaseUrl()}/articles?status=${status}&limit=50`,
      token,
      { cache: "no-store" },
    );
    if (!response.ok) {
      return { rows: [], error: `HTTP ${response.status}` };
    }
    const payload = (await response.json()) as {
      rows?: ArticleRow[];
      nextCursor?: KeysetCursor;
    };
    return {
      rows: Array.isArray(payload.rows) ? payload.rows : [],
      nextCursor: payload.nextCursor,
    };
  } catch {
    return { rows: [], error: "Không gọi được API" };
  }
}

export function TokenGate({ children }: { children: ReactNode }) {
  const [token, setToken] = useCmsToken();
  return (
    <>
      <TokenField token={token} onChange={setToken} />
      {token ? (
        children
      ) : (
        <div style={{ padding: "24px", borderRadius: "12px", border: "1px solid rgba(248,113,113,0.35)", background: "rgba(248,113,113,0.08)" }}>
          Vui lòng đăng nhập CMS tại <a href="/login" style={{ textDecoration: "underline" }}>/login</a> để truy cập bảng điều khiển.
        </div>
      )}
    </>
  );
}

export function AcceptRejectButtons({ rawItemId }: { rawItemId: string }) {
  const { busy, message, setBusy, setMessage } = useAction();

  async function decide(action: "accept" | "reject") {
    const token = readStoredToken();
    if (!token) {
      setMessage("Lỗi: nhập token biên tập ở trên trước.");
      return;
    }
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await authedFetch(
        `${apiBaseUrl()}/raw-items/${rawItemId}/${action}`,
        token,
        { method: "POST", body: "{}" },
      );
      if (!response.ok) {
        setMessage(`Lỗi: ${await readError(response)}`);
        return;
      }
      setMessage(action === "accept" ? "Đã duyệt — tạo story/article." : "Đã loại.");
      window.location.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <span style={{ display: "inline-flex", gap: "6px", alignItems: "center" }}>
      <button
        disabled={busy}
        aria-busy={busy}
        className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
        onClick={() => void decide("accept")}
        type="button"
        style={{
          background: "#2563eb",
          color: "#ffffff",
          border: "none",
          padding: "6px 12px",
          borderRadius: "6px",
          fontSize: "12px",
          fontWeight: 600,
          cursor: busy ? "not-allowed" : "pointer",
          minHeight: "32px",
          boxShadow: "0 1px 2px rgba(37,99,235,0.2)",
        }}
      >
        <span aria-hidden="true">✓</span> Duyệt bài
      </button>
      <button
        disabled={busy}
        aria-busy={busy}
        className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
        onClick={() => void decide("reject")}
        type="button"
        style={{
          background: "#fef2f2",
          color: "#b91c1c",
          border: "1px solid #fecaca",
          padding: "6px 10px",
          borderRadius: "6px",
          fontSize: "12px",
          fontWeight: 600,
          cursor: busy ? "not-allowed" : "pointer",
          minHeight: "32px",
        }}
      >
        <span aria-hidden="true">✕</span> Bỏ qua
      </button>
      <ActionMessage message={message} />
    </span>
  );
}

export function TransitionPublishButtons({
  articleId,
  status,
  revisionId,
}: {
  articleId: string;
  status: string;
  revisionId?: string;
}) {
  const { busy, message, setBusy, setMessage } = useAction();
  const [token] = useCmsToken();
  const targets = ARTICLE_TRANSITIONS[status as keyof typeof ARTICLE_TRANSITIONS] ?? [];

  async function transition(to: string) {
    if (!token) {
      setMessage("Lỗi: cần đăng nhập CMS trước khi chuyển trạng thái.");
      return;
    }
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await fetch(
        `${publishBaseUrl()}/articles/${articleId}/transitions`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ to }),
        },
      );
      if (!response.ok) {
        setMessage(`Lỗi: ${await readError(response)}`);
        return;
      }
      setMessage(`Đã chuyển → ${to}.`);
      window.location.reload();
    } finally {
      setBusy(false);
    }
  }

  async function publish() {
    if (!token) {
      setMessage("Lỗi: cần đăng nhập CMS trước khi publish.");
      return;
    }
    if (!revisionId) {
      setMessage("Lỗi: bài chưa có revision để publish.");
      return;
    }
    setBusy(true);
    setMessage(undefined);
    try {
      const response = await fetch(
        `${publishBaseUrl()}/articles/${articleId}/publish`,
        {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${token}`,
          },
          body: JSON.stringify({ revisionId }),
        },
      );
      if (!response.ok) {
        setMessage(`Lỗi: ${await readError(response)}`);
        return;
      }
      setMessage("Đã publish.");
      window.location.reload();
    } finally {
      setBusy(false);
    }
  }

  return (
    <span style={{ display: "inline-flex", gap: "6px", alignItems: "center", flexWrap: "wrap" }}>
      {targets
        .filter((to) => to !== "published")
        .map((to) => (
          <button
            key={to}
            disabled={busy}
            aria-busy={busy}
            className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
            onClick={() => void transition(to)}
            type="button"
            style={{
              background: "#f3f4f6",
              color: "#374151",
              border: "1px solid #e5e7eb",
              padding: "6px 10px",
              borderRadius: "6px",
              fontSize: "12px",
              fontWeight: 600,
              cursor: busy ? "not-allowed" : "pointer",
              minHeight: "32px",
            }}
          >
            <span aria-hidden="true">→</span> {to}
          </button>
        ))}
      {status === "scheduled" || status === "auto_eligible" || status === "human_review" ? (
        <button
          disabled={busy}
          aria-busy={busy}
          className="focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-500 focus-visible:ring-offset-2"
          onClick={() => void publish()}
          type="button"
          style={{
            background: "#16a34a",
            color: "#ffffff",
            border: "none",
            padding: "6px 14px",
            borderRadius: "6px",
            fontSize: "12px",
            fontWeight: 700,
            cursor: busy ? "not-allowed" : "pointer",
            minHeight: "32px",
            boxShadow: "0 1px 3px rgba(22,163,74,0.3)",
          }}
        >
          <span aria-hidden="true">⚡</span> Xuất bản ngay
        </button>
      ) : null}
      <ActionMessage message={message} />
    </span>
  );
}

export async function fetchArticlesByStatuses(
  statuses: readonly ArticleStatus[],
  token: string,
): Promise<ArticleQueuePage> {
  if (!token || statuses.length === 0) return { rows: [] };
  try {
    const response = await authedFetch(
      `${apiBaseUrl()}/articles?statuses=${statuses.join(",")}&limit=50`,
      token,
      { cache: "no-store" },
    );
    if (!response.ok) {
      return { rows: [], error: `HTTP ${response.status}` };
    }
    const payload = (await response.json()) as {
      rows?: ArticleRow[];
      nextCursor?: KeysetCursor;
    };
    return {
      rows: Array.isArray(payload.rows) ? payload.rows : [],
      nextCursor: payload.nextCursor,
    };
  } catch {
    return { rows: [], error: "Network error" };
  }
}
