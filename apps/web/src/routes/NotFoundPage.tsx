import { ButtonLink, Screen, ui } from "../components/ui";
import { ja } from "../i18n/ja";

export function NotFoundPage() {
  return (
    <Screen>
      <p className={ui.muted}>{ja.notFound}</p>
      <ButtonLink to="/" variant="secondary">
        {ja.common.home}
      </ButtonLink>
    </Screen>
  );
}
