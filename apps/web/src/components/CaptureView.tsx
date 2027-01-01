import React, { useRef } from "react";
import { HabitatIcon, Icon } from "../icons";
import { formatShortDate, HABITATS } from "../types";

interface CaptureViewProps {
  online: boolean;
  previewUrl: string | null;
  photoMeta: string;
  capturedAt: string | null;
  lat: string;
  lng: string;
  setLat: (v: string) => void;
  setLng: (v: string) => void;
  gpsMsg: string;
  habitat: string;
  setHabitat: (v: string) => void;
  notes: string;
  setNotes: (v: string) => void;
  saving: boolean;
  captureErr: string;
  captureMsg: string;
  speciesCount: number;
  onPickPhoto: (file?: File) => void;
  onLocate: () => void;
  onOpenGuide: () => void;
  onSubmit: (e: React.FormEvent) => void;
}

export function CaptureView(props: CaptureViewProps) {
  const cameraRef = useRef<HTMLInputElement | null>(null);
  const galleryRef = useRef<HTMLInputElement | null>(null);

  return (
    <section className="view">
      <div className="page-head">
        <div>
          <span className="eyebrow">Field Entry</span>
          <h2>Record a Sighting</h2>
          <p>Compresses on-device, extracts EXIF GPS &amp; date, and queues offline when signal drops.</p>
        </div>
        <button type="button" className="btn btn-sm" onClick={props.onOpenGuide}>
          <Icon name="book" size={14} /> Field Guide ({props.speciesCount})
        </button>
      </div>

      <form className="capture-grid" onSubmit={props.onSubmit}>
        <div>
          <div className={`dropzone ${props.previewUrl ? "has-photo" : ""}`}>
            {props.previewUrl ? (
              <>
                <img src={props.previewUrl} alt="Sighting preview" />
                <div className="dropzone-scrim">
                  <div className="row" style={{ gap: 6 }}>
                    <span className="pill pill-overlay mono">{props.photoMeta}</span>
                    {props.capturedAt && (
                      <span className="pill pill-overlay mono">EXIF {formatShortDate(props.capturedAt)}</span>
                    )}
                  </div>
                  <div className="row" style={{ gap: 6 }}>
                    <button type="button" className="btn btn-sm btn-overlay" onClick={() => cameraRef.current?.click()}>
                      <Icon name="camera" size={14} /> Retake
                    </button>
                    <button type="button" className="btn btn-sm btn-overlay" onClick={() => galleryRef.current?.click()}>
                      <Icon name="image" size={14} /> Gallery
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <div className="dropzone-empty">
                <div className="specimen-emblem">
                  <Icon name="leaf" size={26} />
                </div>
                <h3>Add a field photograph</h3>
                <p className="muted">
                  Clear diagnostic views help AI and reviewers confirm markings. EXIF is stripped on upload.
                </p>
                <div className="capture-actions">
                  <button type="button" className="btn btn-primary" onClick={() => cameraRef.current?.click()}>
                    <Icon name="camera" size={16} /> Camera
                  </button>
                  <button type="button" className="btn" onClick={() => galleryRef.current?.click()}>
                    <Icon name="image" size={16} /> Gallery
                  </button>
                </div>
              </div>
            )}
          </div>
          <input
            ref={cameraRef}
            type="file"
            accept="image/*"
            capture="environment"
            style={{ display: "none" }}
            onChange={(e) => {
              props.onPickPhoto(e.target.files?.[0]);
              e.currentTarget.value = "";
            }}
          />
          <input
            ref={galleryRef}
            type="file"
            accept="image/*"
            style={{ display: "none" }}
            onChange={(e) => {
              props.onPickPhoto(e.target.files?.[0]);
              e.currentTarget.value = "";
            }}
          />
        </div>

        <div className="plate" style={{ marginBottom: 0 }}>
          <div className="gps-strip">
            <div style={{ minWidth: 0 }}>
              <div className="field-kicker">Location</div>
              <div className="faint mono">{props.gpsMsg || "Tap to lock device GPS"}</div>
            </div>
            <button type="button" className="btn btn-sm" onClick={props.onLocate}>
              <Icon name="pin" size={14} /> {props.gpsMsg ? "Refresh" : "Lock GPS"}
            </button>
          </div>

          <div className="grid-2">
            <div className="field">
              <label htmlFor="cap-lat">Latitude</label>
              <input
                id="cap-lat"
                className="mono"
                inputMode="decimal"
                value={props.lat}
                onChange={(e) => props.setLat(e.target.value)}
                required
              />
            </div>
            <div className="field">
              <label htmlFor="cap-lng">Longitude</label>
              <input
                id="cap-lng"
                className="mono"
                inputMode="decimal"
                value={props.lng}
                onChange={(e) => props.setLng(e.target.value)}
                required
              />
            </div>
          </div>

          <div className="field">
            <label>Habitat</label>
            <div className="chip-rail">
              {HABITATS.map((h) => (
                <button
                  type="button"
                  key={h}
                  className={`chip ${props.habitat === h ? "active" : ""}`}
                  onClick={() => props.setHabitat(h)}
                >
                  <HabitatIcon habitat={h} size={13} />
                  <span>{h}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="field">
            <label htmlFor="cap-notes">Field Notes</label>
            <textarea
              id="cap-notes"
              rows={3}
              value={props.notes}
              onChange={(e) => props.setNotes(e.target.value)}
              placeholder="Behavior, count, substrate, call heard..."
            />
          </div>

          <button type="submit" className="btn btn-primary btn-lg" style={{ width: "100%" }} disabled={props.saving}>
            <Icon name="spark" size={16} />
            {props.saving ? "Compressing & Saving..." : props.online ? "Save & Identify" : "Save Offline"}
          </button>

          {props.captureErr && <div className="form-err">{props.captureErr}</div>}
          {props.captureMsg && <div className="form-ok">{props.captureMsg}</div>}
          <div className="privacy-note">
            Sensitive species (NT/VU/EN/CR) automatically snap to a ~1.6 km grid on the public map.
          </div>
        </div>
      </form>
    </section>
  );
}
