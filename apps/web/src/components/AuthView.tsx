import React from "react";
import { AranyaMark, Icon } from "../icons";
import type { ThemeMode } from "../types";

interface AuthViewProps {
  theme: ThemeMode;
  onToggleTheme: () => void;
  authMode: "login" | "register";
  setAuthMode: (m: "login" | "register") => void;
  displayName: string;
  setDisplayName: (v: string) => void;
  email: string;
  setEmail: (v: string) => void;
  password: string;
  setPassword: (v: string) => void;
  authErr: string;
  authMsg: string;
  onSubmit: (e: React.FormEvent) => void;
}

export function AuthView({
  theme,
  onToggleTheme,
  authMode,
  setAuthMode,
  displayName,
  setDisplayName,
  email,
  setEmail,
  password,
  setPassword,
  authErr,
  authMsg,
  onSubmit,
}: AuthViewProps) {
  return (
    <div className="auth-page">
      <button
        type="button"
        className="icon-btn auth-theme-btn"
        onClick={onToggleTheme}
        title={theme === "dark" ? "Switch to Herbarium Light" : "Switch to Field Archive Dark"}
        aria-label="Toggle theme"
      >
        <Icon name={theme === "dark" ? "sun" : "moon"} size={16} />
      </button>

      <section className="auth-hero">
        <div className="eyebrow">Tarakeshwar Green Mates · West Bengal</div>
        <h1>
          A quiet field journal for <em>living biodiversity.</em>
        </h1>
        <p>
          Photograph birds, butterflies, reptiles, and flora straight from low-signal wetlands and
          woodlands. Photos compress on-device, keep authentic EXIF coordinates, triage through
          scoped AI vision, and compile directly into the People&apos;s Biodiversity Register.
        </p>
        <div className="auth-specs mono">
          <span>Offline-first PWA</span>
          <span>EXIF GPS + Date</span>
          <span>AI Vision Triage</span>
          <span>Sensitive Grid Fuzzing</span>
        </div>
      </section>

      <section className="plate auth-card">
        <div className="brand auth-brand">
          <span className="brand-mark">
            <AranyaMark size={46} />
          </span>
          <div className="brand-text">
            <div className="brand-wordmark-row" aria-label="Aranya">
              <span className="wordmark-bn" lang="bn">অরণ্য</span>
              <span className="wordmark-sep" aria-hidden="true">·</span>
              <span className="wordmark-latin">Aranya</span>
            </div>
            <div className="sub">by Tarakeshwar Green Mates</div>
          </div>
        </div>

        <div className="seg-tabs" role="tablist" style={{ marginBottom: 18 }}>
          <button
            type="button"
            role="tab"
            aria-selected={authMode === "login"}
            className={authMode === "login" ? "active" : ""}
            onClick={() => setAuthMode("login")}
          >
            Sign In
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={authMode === "register"}
            className={authMode === "register" ? "active" : ""}
            onClick={() => setAuthMode("register")}
          >
            Request Access
          </button>
        </div>

        <form onSubmit={onSubmit}>
          {authMode === "register" && (
            <div className="field">
              <label htmlFor="auth-name">Full Name</label>
              <input
                id="auth-name"
                required
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Your name"
              />
            </div>
          )}
          <div className="field">
            <label htmlFor="auth-email">Email</label>
            <input
              id="auth-email"
              type="email"
              required
              autoComplete="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="you@greenmates.org"
            />
          </div>
          <div className="field">
            <label htmlFor="auth-pass">Password</label>
            <input
              id="auth-pass"
              type="password"
              required
              autoComplete={authMode === "login" ? "current-password" : "new-password"}
              minLength={authMode === "register" ? 8 : 1}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              placeholder="••••••••"
            />
          </div>
          <button className="btn btn-primary btn-lg" style={{ width: "100%", marginTop: 6 }} type="submit">
            {authMode === "login" ? "Open Field Log" : "Request Contributor Access"}
          </button>
          {authErr && <div className="form-err">{authErr}</div>}
          {authMsg && <div className="form-ok">{authMsg}</div>}
        </form>
      </section>
    </div>
  );
}
