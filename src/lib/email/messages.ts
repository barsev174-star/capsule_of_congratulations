import { emailSite, renderBrandedEmail } from "./branding";
import type { EventReminder } from "@/lib/reminders/types";

export function organizerAccessEmail(accessUrl: string, gift: boolean) {
  return renderBrandedEmail({
    subject: gift ? "Подтвердите email для личного подарка — Slovesto" : "Ссылка для входа в Slovesto",
    title: gift ? "Подтвердите email" : "Войдите в Slovesto",
    paragraphs: [gift
      ? "Подтвердите адрес, чтобы открыть свой личный подарок и продолжить с текущего шага."
      : "Откройте свои открытки и подарки по ссылке ниже. Пароль не нужен.",
    "Ссылка действует 15 минут и сработает один раз."],
    action: { label: gift ? "Подтвердить email" : "Войти в кабинет", href: accessUrl },
    footer: ["Если вы не запрашивали это письмо, просто проигнорируйте его."]
  });
}

export function personalGiftEmail(kind: "ready" | "paid" | "manage" | "recipient", url: string, manage: string) {
  switch (kind) {
    case "recipient":
      return renderBrandedEmail({
        subject: "Для вас приготовили маленькое чудо 🎁",
        title: "Внутри — маленькое чудо",
        paragraphs: [
          "Кто-то захотел порадовать вас и приготовил особенный подарок.",
          "В нём — личные послания, тёплые слова и немного волшебства. Самое интересное ждёт внутри."
        ],
        action: { label: "Открыть мой подарок", href: url },
        closing: ["С теплом, Slovesto"],
        giftIllustration: true,
        footer: ["Даритель указал этот адрес для вручения личного подарка. По вопросам использования адреса и для прекращения приглашений напишите в поддержку."]
      }, new URL(url).origin);
    case "ready":
      return renderBrandedEmail({
        subject: "Ваш подарок готов к вручению — Slovesto",
        title: "Подарок готов к вручению",
        paragraphs: ["Отправьте близкому человеку ссылку получателя. В управлении подарком можно скачать QR-карточку или отправить приглашение по email."],
        action: { label: "Управление подарком", href: manage },
        extraLinks: [{ label: "Ссылка для получателя", href: url }]
      }, new URL(manage).origin);
    case "paid":
      return renderBrandedEmail({
        subject: "Оплата подарка подтверждена — Slovesto",
        title: "Подарок оплачен",
        paragraphs: ["Откройте подарок, проверьте содержимое и подготовьте его к вручению."],
        action: { label: "Перейти к подарку", href: url }
      }, new URL(url).origin);
    case "manage":
      return renderBrandedEmail({
        subject: "Ссылка для управления подарком — Slovesto",
        title: "Управление подарком",
        paragraphs: ["Откройте свой подарок. Если потребуется войти в Slovesto, используйте адрес, на который пришло это письмо."],
        action: { label: "Открыть управление", href: url }
      }, new URL(url).origin);
  }
}

export function reminderConfirmationEmail(schedule: EventReminder["schedule"], cancellationToken: string, site: string) {
  const scheduleText = schedule === "seven_days_before"
    ? "Пришлём письмо за 7 дней до события, чтобы вы успели собрать открытку."
    : schedule === "next_day"
      ? "Напомним завтра утром."
      : "Отдельное напоминание отправлять не будем. Вы можете начать собирать открытку сейчас.";
  return renderBrandedEmail({
    subject: "Напоминание сохранено — Slovesto",
    title: "Напоминание сохранено",
    paragraphs: [scheduleText],
    action: { label: "Создать открытку сейчас", href: `${site}/manage/new` },
    extraLinks: schedule === "confirmation_only" ? [] : [
      { label: "Отменить напоминание", href: `${site}/reminders/cancel/${encodeURIComponent(cancellationToken)}` }
    ]
  }, site);
}

export function scheduledReminderEmail(sevenDaysBefore: boolean, site: string) {
  return renderBrandedEmail({
    subject: "Пора собрать открытку — Slovesto",
    title: "Пора собрать открытку",
    paragraphs: [sevenDaysBefore ? "До события осталось 7 дней." : "Событие уже скоро.",
      "Пригласите близких добавить тёплые слова и фотографии в общую открытку."],
    action: { label: "Собрать открытку", href: `${site}/manage/new` }
  }, site);
}

export function supportAlertEmail(category: string, requestId: string) {
  return renderBrandedEmail({
    subject: "Новое обращение в поддержку Slovesto",
    title: `Обращение №${requestId.slice(0, 8).toUpperCase()}`,
    paragraphs: [`Категория: ${category}.`, "Текст обращения и контакт для ответа доступны в панели администратора."],
    action: { label: "Открыть обращения", href: `${emailSite()}/admin/support?request=${encodeURIComponent(requestId)}` }
  });
}

export function criticalAlertEmail(event: string, errorId: string) {
  return renderBrandedEmail({
    subject: "Сбой в работе Slovesto",
    title: "Нужна проверка Slovesto",
    paragraphs: [`Событие: ${event}.`, `Идентификатор ошибки: ${errorId}.`],
    action: { label: "Открыть журнал ошибок", href: `${emailSite()}/admin/analytics?days=7` }
  });
}
