/**
 * The Profile section of the Settings page: the name Vex calls the user.
 *
 * The same stored profile the "Personalize Vex" dialog edits
 * (`VexSetupDialog.tsx`), read through the same query, so a save here shows
 * there and in the next reply. A save sends only the field it edits (a
 * patch), so it never clears the instructions, tone or traits the dialog set.
 */

import { useEffect, useId, useRef, useState, type JSX } from "react";
import {
  DISPLAY_NAME_MAX_LENGTH,
  DISPLAY_NAME_RULE_MESSAGE,
  isPlainDisplayName,
} from "@shared/schemas/user-profile.js";
import { Button } from "../../../../components/ui/button.js";
import { Input } from "../../../../components/ui/input.js";
import { useSetUserProfile, useUserProfile } from "../../../../lib/api/user-profile.js";

export function ProfileSection(): JSX.Element {
  const profileQuery = useUserProfile();
  const loaded = profileQuery.data?.ok === true ? profileQuery.data.data : null;
  const loadFailed = profileQuery.data !== undefined && profileQuery.data.ok === false;

  return (
    <div className="vex-prefs__list" data-vex-settings-profile>
      <NameRow storedName={loaded === null ? undefined : (loaded.displayName ?? null)} />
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
