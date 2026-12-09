import type { FormEvent } from "react";
import { useState } from "react";
import { useNavigate } from "react-router";
import { ROOM_CODE_LENGTH, roomCodeSchema } from "@werewolf-gm/shared";
import { Button, ErrorText, Screen, ui } from "../../components/ui";
import { ja } from "../../i18n/ja";

export function JoinCodePage() {
  const navigate = useNavigate();
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const parsed = roomCodeSchema.safeParse(code);
    if (!parsed.success) {
      setError(ja.errors.NOT_FOUND);
      return;
    }
    void navigate(`/join/${parsed.data}`);
  };

  return (
    <Screen title={ja.join.title} backTo="/">
      <form onSubmit={submit} className={ui.stack}>
        <label className={ui.field}>
          <span className={ui.label}>{ja.join.codeLabel}</span>
          <input
            className={ui.codeInput}
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            maxLength={ROOM_CODE_LENGTH}
            autoCapitalize="characters"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            inputMode="text"
            required
          />
        </label>
        <ErrorText message={error} />
        <Button type="submit" disabled={code.length !== ROOM_CODE_LENGTH}>
          {ja.join.next}
        </Button>
      </form>
    </Screen>
  );
}
