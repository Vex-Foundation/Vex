/**
 * The Profile section of the Settings page: the name Vex calls the user, and
 * the time zone Vex states local times in (or this device's zone).
 *
 * The same stored profile the "Personalize Vex" dialog edits
 * (`VexSetupDialog.tsx`), read through the same query, so a save here shows
 * there and in the next reply. A save sends only the field it edits (a
 * patch), so it never clears the instructions, tone or traits the dialog set.
 *
 * The zone moves only the agent's clock. Dates the app itself shows stay on
 * this device's zone (owner decision 4), so when the two differ the row says
 * which one the app uses.
 */

import { useEffect, useId, useMemo, useRef, useState, type JSX } from "react";
import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_RULE_MESSAGE,
  isPlainDisplayName,
} from "@shared/schemas/user-profile.js";
import { Button } from "../../../../components/ui/button.js";
import { Input } from "../../../../components/ui/input.js";
import { useSetUserProfile, useUserProfile } from "../../../../lib/api/user-profile.js";
import { deviceTimeZone, listTimeZones, searchTimeZones, timeZoneLabel } from "./time-zones.js";

export function ProfileSection(): JSX.Element {
  const profileQuery = useUserProfile();
  const loaded = profileQuery.data?.ok === true ? profileQuery.data.data : null;
  const loadFailed = profileQuery.data !== undefined && profileQuery.data.ok === false;

  return (
    <div className="vex-prefs__list" data-vex-settings-profile>
      <NameRow storedName={loaded === null ? undefined : (loaded.displayName ?? null)} />
      <ZoneRow storedZone={loaded === null ? undefined : (loaded.timezone ?? null)} />
      {loadFailed ? (
        <p role="status" className="vex-set__note">
          Could not read your profile. Reopen this section to retry.
        </p>
      ) : null}
    </div>
  );
}

/** `storedName` is `undefined` until the profile loads, `null` when unset. */
function NameRow({ storedName }: { readonly storedName: string | null | undefined }): JSX.Element {
  const setProfile = useSetUserProfile();
  const inputId = useId();
  const hintId = useId();
  const [value, setValue] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  // Seed once the stored name arrives, and again after a save lands, but
  // never over what the user is typing.
  const dirtyRef = useRef(false);
  useEffect(() => {
    if (storedName === undefined || dirtyRef.current) return;
    setValue(storedName ?? "");
  }, [storedName]);

  const trimmed = value.trim();
  const refused = trimmed !== "" && !isPlainDisplayName(trimmed);
  const unchanged = storedName !== undefined && trimmed === (storedName ?? "");
  const saving = setProfile.isPending;
  const disabled = storedName === undefined || saving || refused || unchanged;

  const save = async (): Promise<void> => {
    if (disabled) return;
    setMessage(null);
    const outcome = await setProfile.mutateAsync({ displayName: trimmed === "" ? null : trimmed });
    if (!outcome.ok) {
      setMessage("Could not save. Try again.");
      return;
    }
    dirtyRef.current = false;
    setMessage(trimmed === "" ? "Cleared. Vex will not use a name." : `Saved. Vex will call you ${trimmed}.`);
  };

  return (
    <div className="vex-pref" data-vex-settings-profile-name>
      <div>
        <label htmlFor={inputId} className="vex-pref__title">
          Name
        </label>
        <p className="vex-pref__help">
          What Vex calls you. One line, up to {DISPLAY_NAME_MAX_LENGTH} characters. Leave it empty
          for no name.
        </p>
        {refused ? (
          <p id={hintId} className="vex-pref__help" role="alert">
            {DISPLAY_NAME_RULE_MESSAGE}
          </p>
        ) : null}
        {message !== null ? (
          <p role="status" className="vex-pref__help">
            {message}
          </p>
        ) : null}
      </div>
      <div className="vex-pref__control">
        <Input
          id={inputId}
          className="w-[220px]"
          maxLength={DISPLAY_NAME_MAX_LENGTH}
          placeholder="Your name"
          autoComplete="off"
          disabled={storedName === undefined}
          value={value}
          aria-invalid={refused}
          aria-describedby={refused ? hintId : undefined}
          onChange={(event) => {
            dirtyRef.current = true;
            setMessage(null);
            setValue(event.target.value);
          }}
          onKeyDown={(event) => {
            if (event.key === "Enter") void save();
          }}
        />
        <Button variant="quiet" size="sm" disabled={disabled} onClick={() => void save()}>
          {saving ? "Saving…" : "Save"}
        </Button>
      </div>
    </div>
  );
}

/** `storedZone` is `undefined` until the profile loads, `null` when following this device. */
function ZoneRow({ storedZone }: { readonly storedZone: string | null | undefined }): JSX.Element {
  const setProfile = useSetUserProfile();
  const searchId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const zones = useMemo(() => listTimeZones(), []);
  const device = useMemo(() => deviceTimeZone(), []);
  const matches = searchTimeZones(zones, query);
  const saving = setProfile.isPending;
  const loaded = storedZone !== undefined;
  const chosen = storedZone ?? null;

  const choose = async (zone: string | null): Promise<void> => {
    if (!loaded || saving || zone === chosen) return;
    setMessage(null);
    const outcome = await setProfile.mutateAsync({ timezone: zone });
    if (!outcome.ok) {
      setMessage("Could not save. Try again.");
      return;
    }
    setQuery("");
    setMessage(zone === null ? "Saved. Vex follows this device's time zone." : `Saved. Vex states times in ${timeZoneLabel(zone)}.`);
  };

  return (
    <div className="vex-pref" data-vex-settings-profile-zone>
      <div>
        <label htmlFor={searchId} className="vex-pref__title">
          Time zone
        </label>
        <p className="vex-pref__help" data-vex-profile-zone-current>
          {!loaded
            ? "-"
            : chosen === null
              ? `This device's time zone (${timeZoneLabel(device)}).`
              : `${timeZoneLabel(chosen)}. Vex states local times in this zone.`}
        </p>
        {loaded && chosen !== null && chosen !== device ? (
          <p className="vex-pref__help" data-vex-profile-zone-device>
            Dates in the app follow {timeZoneLabel(device)} (device zone).
          </p>
        ) : null}
        {message !== null ? (
          <p role="status" className="vex-pref__help">
            {message}
          </p>
        ) : null}
      </div>
      <div className="vex-pref__control flex-col items-stretch">
        <Input
          id={searchId}
          className="w-[220px]"
          placeholder="Search a city or zone"
          autoComplete="off"
          role="combobox"
          aria-expanded={matches.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          disabled={!loaded || saving}
          value={query}
          onChange={(event) => {
            setMessage(null);
            setQuery(event.target.value);
          }}
        />
        {matches.length > 0 ? (
          <ul id={listId} role="listbox" aria-label="Time zones" className="flex w-[220px] flex-col">
            {matches.map((zone) => (
              <li key={zone} role="option" aria-selected={zone === chosen}>
                <button
                  type="button"
                  className="w-full px-2 py-1 text-left text-[14px] text-ink-primary hover:bg-surface-field"
                  disabled={saving}
                  onClick={() => void choose(zone)}
                >
                  {timeZoneLabel(zone)}
                </button>
              </li>
            ))}
          </ul>
        ) : query.trim() !== "" ? (
          <p className="vex-pref__help">No zone matches.</p>
        ) : null}
        <Button
          variant="quiet"
          size="sm"
          disabled={!loaded || saving || chosen === null}
          onClick={() => void choose(null)}
        >
          Use this device&apos;s time zone
        </Button>
      </div>
    </div>
  );
}
