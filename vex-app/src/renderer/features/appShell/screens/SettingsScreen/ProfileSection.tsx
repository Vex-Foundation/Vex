/**
 * The Profile section of the Settings page: the member's own picture (first,
 * as on VEX Cloud, `ProfilePictureRow.tsx`), the name Vex calls the user, and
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

import { useEffect, useId, useMemo, useRef, useState, type JSX, type KeyboardEvent } from "react";
import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_RULE_MESSAGE,
  isPlainDisplayName,
} from "@shared/schemas/user-profile.js";
import { Button } from "../../../../components/ui/button.js";
import { Input } from "../../../../components/ui/input.js";
import { useSetUserProfile, useUserProfile } from "../../../../lib/api/user-profile.js";
import { cn } from "../../../../lib/utils.js";
import { ProfilePictureRow } from "./ProfilePictureRow.js";
import { deviceTimeZone, listTimeZones, searchTimeZones, timeZoneLabel } from "./time-zones.js";

export function ProfileSection(): JSX.Element {
  const profileQuery = useUserProfile();
  const loaded = profileQuery.data?.ok === true ? profileQuery.data.data : null;
  const loadFailed = profileQuery.data !== undefined && profileQuery.data.ok === false;

  return (
    <div className="vex-prefs__list" data-vex-settings-profile>
      <ProfilePictureRow />
      <NameRow storedName={loaded === null ? undefined : (loaded.displayName ?? null)} />
      <ZoneRow storedZone={loaded === null ? undefined : (loaded.timezone ?? null)} readFailed={loadFailed} />
      {loadFailed ? (
        <div role="status" className="vex-set__note flex items-center gap-3" data-vex-profile-load-failed>
          <span>Could not read your profile.</span>
          <Button
            variant="quiet"
            size="sm"
            disabled={profileQuery.isFetching}
            onClick={() => void profileQuery.refetch()}
          >
            {profileQuery.isFetching ? "Retrying…" : "Retry"}
          </Button>
        </div>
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

/**
 * `storedZone` is `undefined` until the profile loads, `null` when following
 * this device.
 *
 * The search is a combobox over a listbox, as `LighterMarketField`: focus
 * stays in the field, the active zone is its `aria-activedescendant`,
 * ArrowUp and ArrowDown move, Enter chooses, Escape closes the list.
 */
function ZoneRow({
  storedZone,
  readFailed,
}: {
  readonly storedZone: string | null | undefined;
  readonly readFailed: boolean;
}): JSX.Element {
  const setProfile = useSetUserProfile();
  const searchId = useId();
  const listId = useId();
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(true);
  const [activeIndex, setActiveIndex] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const zones = useMemo(() => listTimeZones(), []);
  const device = useMemo(() => deviceTimeZone(), []);
  const matches = searchTimeZones(zones, query);
  const saving = setProfile.isPending;
  const loaded = storedZone !== undefined;
  const chosen = storedZone ?? null;
  const showList = open && matches.length > 0;

  useEffect(() => setActiveIndex(0), [query]);

  const choose = async (zone: string | null): Promise<void> => {
    if (!loaded || saving || zone === chosen) return;
    setMessage(null);
    const outcome = await setProfile.mutateAsync({ timezone: zone });
    if (!outcome.ok) {
      setMessage("Could not save. Try again.");
      return;
    }
    setQuery("");
    setOpen(true);
    setMessage(zone === null ? "Saved. Vex follows this device's time zone." : `Saved. Vex states times in ${timeZoneLabel(zone)}.`);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>): void => {
    if (!showList) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      setActiveIndex((index) => Math.min(matches.length - 1, index + 1));
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      setActiveIndex((index) => Math.max(0, index - 1));
    } else if (event.key === "Enter") {
      event.preventDefault();
      const zone = matches[activeIndex];
      if (zone !== undefined) void choose(zone);
    } else if (event.key === "Escape") {
      event.preventDefault();
      setOpen(false);
    }
  };

  return (
    <div className="vex-pref" data-vex-settings-profile-zone>
      <div>
        <label htmlFor={searchId} className="vex-pref__title">
          Time zone
        </label>
        <p className="vex-pref__help" data-vex-profile-zone-current>
          {!loaded
            ? readFailed
              ? "Your time zone could not be read."
              : "Loading your time zone…"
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
          aria-expanded={showList}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={showList ? `${listId}-${String(activeIndex)}` : undefined}
          disabled={!loaded || saving}
          value={query}
          onChange={(event) => {
            setMessage(null);
            setOpen(true);
            setQuery(event.target.value);
          }}
          onKeyDown={onKeyDown}
        />
        {showList ? (
          <ul id={listId} role="listbox" aria-label="Time zones" className="flex w-[220px] flex-col">
            {matches.map((zone, index) => (
              <li
                key={zone}
                id={`${listId}-${String(index)}`}
                role="option"
                aria-selected={index === activeIndex}
                aria-disabled={saving || undefined}
                data-vex-zone-chosen={zone === chosen ? "true" : undefined}
                onClick={() => void choose(zone)}
                onMouseEnter={() => setActiveIndex(index)}
                className={cn(
                  "cursor-pointer px-2 py-1 text-left text-[14px] text-ink-primary",
                  index === activeIndex && "bg-interactive-hover outline outline-2 -outline-offset-2 outline-focus",
                )}
              >
                {timeZoneLabel(zone)}
              </li>
            ))}
          </ul>
        ) : open && query.trim() !== "" ? (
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
