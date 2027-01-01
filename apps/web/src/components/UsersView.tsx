import React from "react";

interface UsersViewProps {
  users: Record<string, unknown>[];
  onApprove: (id: string) => void;
  onChangeRole: (id: string, role: string) => void;
}

export function UsersView({ users, onApprove, onChangeRole }: UsersViewProps) {
  return (
    <section className="view">
      <div className="page-head">
        <div>
          <span className="eyebrow">Coordinator Controls</span>
          <h2>Members &amp; Permissions</h2>
          <p>Approve volunteer accounts and assign reviewer or coordinator roles.</p>
        </div>
      </div>

      <div className="plate list-plate">
        {!users.length && <div className="muted" style={{ padding: "12px 0" }}>No members loaded yet.</div>}
        {users.map((u) => (
          <div key={String(u.id)} className="list-row">
            <div style={{ minWidth: 0 }}>
              <div className="row" style={{ gap: 8 }}>
                <strong>{String(u.display_name)}</strong>
                <span className={u.approved ? "pill pill-ok" : "pill pill-warn"}>
                  {u.approved ? "approved" : "pending"}
                </span>
              </div>
              <div className="faint">{String(u.email)}</div>
            </div>
            <div className="row" style={{ gap: 8 }}>
              {!u.approved && (
                <button className="btn btn-primary btn-sm" onClick={() => onApprove(String(u.id))}>
                  Approve
                </button>
              )}
              <select
                className="role-select"
                value={String(u.role)}
                onChange={(e) => onChangeRole(String(u.id), e.target.value)}
              >
                <option value="contributor">contributor</option>
                <option value="reviewer">reviewer</option>
                <option value="coordinator">coordinator</option>
              </select>
            </div>
          </div>
        ))}
      </div>
    </section>
  );
}
