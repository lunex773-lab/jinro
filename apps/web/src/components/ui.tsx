import type { ButtonHTMLAttributes, ReactNode } from "react";
import { Link } from "react-router";
import { ja } from "../i18n/ja";
import styles from "./ui.module.css";

export { styles as ui };

export function Screen(props: { title?: string; backTo?: string; children: ReactNode }) {
  return (
    <main className={styles.screen}>
      {(props.title !== undefined || props.backTo !== undefined) && (
        <header className={styles.header}>
          {props.backTo !== undefined && (
            <Link to={props.backTo} className={styles.backLink}>
              ← {ja.common.back}
            </Link>
          )}
          {props.title !== undefined && <h1 className={styles.title}>{props.title}</h1>}
        </header>
      )}
      {props.children}
    </main>
  );
}

export function Card(props: { title?: string; children: ReactNode }) {
  return (
    <section className={styles.card}>
      {props.title !== undefined && <h2 className={styles.cardTitle}>{props.title}</h2>}
      {props.children}
    </section>
  );
}

type Variant = "primary" | "secondary" | "danger";

export function Button({
  variant = "primary",
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant }) {
  return (
    <button
      type="button"
      {...rest}
      className={[styles.button, styles[variant], className].filter(Boolean).join(" ")}
    />
  );
}

export function ButtonLink(props: { to: string; variant?: Variant; children: ReactNode }) {
  return (
    <Link to={props.to} className={`${styles.button} ${styles[props.variant ?? "primary"]}`}>
      {props.children}
    </Link>
  );
}

export function ErrorText(props: { message: string | null }) {
  if (props.message === null) return null;
  return (
    <p role="alert" className={styles.error}>
      {props.message}
    </p>
  );
}
