import { recordTrappedOutbound, type SqlExecutor } from "@cakebase/db";

export type EmailTemplateName = "verify_email" | "password_reset" | "org_invite" | "magic_link";

export type SupportedLocale = "en" | "fr" | "es" | "de";

export interface EmailMessage {
  to: string;
  subject: string;
  html: string;
  text: string;
  from?: string;
  template?: EmailTemplateName;
  locale?: string;
}

export type LiveEmailSender = (msg: EmailMessage) => Promise<{ messageId?: string } | void>;

interface RenderedTemplate {
  subject: string;
  html: string;
  text: string;
}

type TemplateRenderer = (vars: Record<string, string>) => RenderedTemplate;

const TEMPLATES: Record<SupportedLocale, Record<EmailTemplateName, TemplateRenderer>> = {
  en: {
    verify_email: (v) => ({
      subject: `Verify your email address`,
      text: `Hello ${v.name ?? "there"}, verify your email using this link: ${v.url ?? ""}`,
      html: `<p>Hello ${v.name ?? "there"},</p><p>Verify your email using <a href="${v.url ?? ""}">this link</a>.</p>`,
    }),
    password_reset: (v) => ({
      subject: `Reset your password`,
      text: `Hello ${v.name ?? "there"}, reset your password here: ${v.url ?? ""}`,
      html: `<p>Hello ${v.name ?? "there"},</p><p>Reset your password <a href="${v.url ?? ""}">here</a>.</p>`,
    }),
    org_invite: (v) => ({
      subject: `You are invited to join ${v.orgName ?? "an organization"}`,
      text: `Join ${v.orgName ?? "the organization"} here: ${v.url ?? ""}`,
      html: `<p>You are invited to join <strong>${v.orgName ?? "the organization"}</strong>.</p><p><a href="${v.url ?? ""}">Accept invitation</a></p>`,
    }),
    magic_link: (v) => ({
      subject: `Your sign-in link`,
      text: `Sign in using this link: ${v.url ?? ""}`,
      html: `<p>Click <a href="${v.url ?? ""}">here</a> to sign in.</p>`,
    }),
  },
  fr: {
    verify_email: (v) => ({
      subject: `Vérifiez votre adresse e-mail`,
      text: `Bonjour ${v.name ?? ""}, vérifiez votre e-mail via ce lien : ${v.url ?? ""}`,
      html: `<p>Bonjour ${v.name ?? ""},</p><p>Vérifiez votre e-mail via <a href="${v.url ?? ""}">ce lien</a>.</p>`,
    }),
    password_reset: (v) => ({
      subject: `Réinitialisez votre mot de passe`,
      text: `Bonjour ${v.name ?? ""}, réinitialisez votre mot de passe ici : ${v.url ?? ""}`,
      html: `<p>Bonjour ${v.name ?? ""},</p><p>Réinitialisez votre mot de passe <a href="${v.url ?? ""}">ici</a>.</p>`,
    }),
    org_invite: (v) => ({
      subject: `Invitation à rejoindre ${v.orgName ?? "une organisation"}`,
      text: `Rejoignez ${v.orgName ?? "l'organisation"} ici : ${v.url ?? ""}`,
      html: `<p>Vous êtes invité à rejoindre <strong>${v.orgName ?? "l'organisation"}</strong>.</p><p><a href="${v.url ?? ""}">Accepter l'invitation</a></p>`,
    }),
    magic_link: (v) => ({
      subject: `Votre lien de connexion`,
      text: `Connectez-vous via ce lien : ${v.url ?? ""}`,
      html: `<p>Cliquez <a href="${v.url ?? ""}">ici</a> pour vous connecter.</p>`,
    }),
  },
  es: {
    verify_email: (v) => ({
      subject: `Verifica tu correo electrónico`,
      text: `Hola ${v.name ?? ""}, verifica tu correo con este enlace: ${v.url ?? ""}`,
      html: `<p>Hola ${v.name ?? ""},</p><p>Verifica tu correo con <a href="${v.url ?? ""}">este enlace</a>.</p>`,
    }),
    password_reset: (v) => ({
      subject: `Restablece tu contraseña`,
      text: `Hola ${v.name ?? ""}, restablece tu contraseña aquí: ${v.url ?? ""}`,
      html: `<p>Hola ${v.name ?? ""},</p><p>Restablece tu contraseña <a href="${v.url ?? ""}">aquí</a>.</p>`,
    }),
    org_invite: (v) => ({
      subject: `Invitación para unirte a ${v.orgName ?? "una organización"}`,
      text: `Únete a ${v.orgName ?? "la organización"} aquí: ${v.url ?? ""}`,
      html: `<p>Has sido invitado a unirte a <strong>${v.orgName ?? "la organización"}</strong>.</p><p><a href="${v.url ?? ""}">Aceptar invitación</a></p>`,
    }),
    magic_link: (v) => ({
      subject: `Tu enlace de inicio de sesión`,
      text: `Inicia sesión con este enlace: ${v.url ?? ""}`,
      html: `<p>Haz clic <a href="${v.url ?? ""}">aquí</a> para iniciar sesión.</p>`,
    }),
  },
  de: {
    verify_email: (v) => ({
      subject: `Bestätige deine E-Mail-Adresse`,
      text: `Hallo ${v.name ?? ""}, bestätige deine E-Mail über diesen Link: ${v.url ?? ""}`,
      html: `<p>Hallo ${v.name ?? ""},</p><p>Bestätige deine E-Mail über <a href="${v.url ?? ""}">diesen Link</a>.</p>`,
    }),
    password_reset: (v) => ({
      subject: `Setze dein Passwort zurück`,
      text: `Hallo ${v.name ?? ""}, setze dein Passwort hier zurück: ${v.url ?? ""}`,
      html: `<p>Hallo ${v.name ?? ""},</p><p>Setze dein Passwort <a href="${v.url ?? ""}">hier</a> zurück.</p>`,
    }),
    org_invite: (v) => ({
      subject: `Einladung zu ${v.orgName ?? "einer Organisation"}`,
      text: `Tritt ${v.orgName ?? "der Organisation"} hier bei: ${v.url ?? ""}`,
      html: `<p>Du wurdest eingeladen, <strong>${v.orgName ?? "der Organisation"}</strong> beizutreten.</p><p><a href="${v.url ?? ""}">Einladung annehmen</a></p>`,
    }),
    magic_link: (v) => ({
      subject: `Dein Anmeldelink`,
      text: `Melde dich über diesen Link an: ${v.url ?? ""}`,
      html: `<p>Klicke <a href="${v.url ?? ""}">hier</a>, um dich anzumelden.</p>`,
    }),
  },
};

export function renderEmailTemplate(
  template: EmailTemplateName,
  vars: Record<string, string>,
  locale?: string,
): RenderedTemplate {
  const baseLocale = (locale?.toLowerCase().split("-")[0] ?? "en") as SupportedLocale;
  const bundle = TEMPLATES[baseLocale] ?? TEMPLATES.en;
  return bundle[template](vars);
}

export interface SendEmailResult {
  delivered: boolean;
  trapped: boolean;
  sinkId?: string;
  messageId?: string;
}

export async function sendEmail(
  conn: SqlExecutor,
  branch: string,
  tenantId: string,
  msg: EmailMessage,
  liveSender?: LiveEmailSender,
): Promise<SendEmailResult> {
  // Leak-Proof Branch Rule: non-main branches ALWAYS trap outbound emails in _cakebase_branch_sink.
  if (branch !== "main" || !liveSender) {
    const trapped = await recordTrappedOutbound(conn, {
      branch,
      tenantId,
      kind: "email",
      recipient: msg.to,
      subject: msg.subject,
      payload: {
        to: msg.to,
        from: msg.from,
        subject: msg.subject,
        html: msg.html,
        text: msg.text,
        template: msg.template,
        locale: msg.locale,
      },
    });
    return { delivered: false, trapped: true, sinkId: trapped.id };
  }

  const res = await liveSender(msg);
  return {
    delivered: true,
    trapped: false,
    messageId: res?.messageId,
  };
}
