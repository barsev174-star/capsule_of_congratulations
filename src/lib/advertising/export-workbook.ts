import { createHmac } from "node:crypto";
import ExcelJS from "exceljs";
import { isProductTemplateId, occasions } from "@/lib/cards/templates";
import { listPersonalGiftTemplates } from "@/lib/personal-gifts/registry";
import { isAdvertisingLanding } from "./attribution";
import type { AdvertisingExportData } from "./export-data";
import type { GiftAdvertisingExport } from "./export-gifts";
import type { ExportRange } from "./export-range";

type Column = { label: string; width: number; format?: string };
type Cell = string | number | Date | null;
const dayFormat = "yyyy-mm-dd";
const timestampFormat = "yyyy-mm-dd hh:mm:ss";
const moneyFormat = "#,##0.00";
const column = (label: string, width: number, format?: string): Column => ({ label, width, format });
const rub = (kopecks: number) => kopecks / 100;
const day = (value: string | null) => value ? new Date(`${value}T00:00:00Z`) : null;
const directId = (value: string | null) => value && /^[1-9]\d{0,19}$/.test(value) ? value : null;
const safeTag = (value: string | null, ids: (string | null)[] = []) =>
  value && /^[a-z\d][a-z\d_.-]{0,63}$/i.test(value) && (!/\d{7,}/.test(value) || ids.includes(value)) ? value : null;

const qualityLabels: Record<string, string> = {
  unknown: "Нет истории входа",
  first_touch_only: "Только первый вход",
  partial: "Некоторые ID Директа отсутствуют",
  complete_tags: "Все три ID Директа"
};

function addSheet(
  workbook: ExcelJS.Workbook, name: string, subtitle: string, columns: Column[], rows: Cell[][],
  { freezeId = false, wrapLast = false } = {}
) {
  const sheet = workbook.addWorksheet(name, {
    views: [{ state: "frozen", ySplit: 4, xSplit: freezeId ? 1 : 0, showGridLines: false }]
  });
  sheet.columns = columns.map(({ width, format }) => ({
    width, style: { font: { name: "Arial", size: 10, color: { argb: "FF202124" } }, numFmt: format, alignment: { vertical: "middle" } }
  }));
  const title = sheet.addRow([name]);
  title.height = 23;
  title.getCell(1).font = { name: "Arial", size: 14, bold: true, color: { argb: "FF202124" } };
  const context = sheet.addRow([subtitle]);
  context.height = 19;
  context.getCell(1).font = { name: "Arial", size: 10, italic: true, color: { argb: "FF5F6368" } };
  sheet.addRow([]);
  const header = sheet.addRow(columns.map(({ label }) => label));
  header.height = 34;
  header.eachCell((cell) => {
    cell.font = { name: "Arial", size: 10, bold: true, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FF303640" } };
    cell.alignment = { vertical: "middle", horizontal: "center", wrapText: true };
    cell.border = { right: { style: "thin", color: { argb: "FFFFFFFF" } } };
  });
  for (const values of rows) {
    // String values are written as string cells, even if they resemble formulas.
    const row = sheet.addRow(values);
    row.height = wrapLast ? 29 : 17;
    if (wrapLast) row.getCell(columns.length).alignment = { vertical: "middle", wrapText: true };
  }
  sheet.autoFilter = { from: { row: 4, column: 1 }, to: { row: Math.max(sheet.rowCount, 4), column: columns.length } };
}

type WorkbookDates = Pick<AdvertisingExportData, "as_of" | "start_at" | "end_at">;
type WorkbookData = WorkbookDates & { collective: AdvertisingExportData | null; personal: GiftAdvertisingExport | null };
type LocalTime = (value: string | null) => Date | null;
type CohortLabel = (label: string) => string;

export async function buildAdvertisingWorkbook(data: WorkbookData, range: ExportRange, secret: string) {
  const workbook = new ExcelJS.Workbook();
  workbook.creator = "Slovesto";
  workbook.created = new Date(data.as_of);
  const formatter = new Intl.DateTimeFormat("sv-SE", {
    timeZone: range.zone, year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23"
  });
  const localTime = (value: string | null) => {
    if (!value) return null;
    // Excel has no timezone-aware timestamp type. Encode the report's local wall-clock time.
    return new Date(formatter.format(new Date(value)).replace(" ", "T") + "Z");
  };
  const cohort = (str: string) => `${str} · ${range.zone}`;
  if (data.collective) addCollectiveSheets(workbook, data.collective, range, secret, localTime, cohort);
  if (data.personal) addGiftSheets(workbook, data.personal, data, secret, localTime, cohort);
  return workbook.xlsx.writeBuffer();
}

const exportKey = (kind: "card" | "gift", id: string, secret: string) =>
  kind + "_" + createHmac("sha256", secret).update(`advertising-export:${kind}:v1:${id}`).digest("hex").slice(0, 24);

function addCollectiveSheets(workbook: ExcelJS.Workbook, data: AdvertisingExportData, range: ExportRange,
  secret: string, localTime: LocalTime, cohort: CohortLabel
) {
  const cardKey = (id: string) => exportKey("card", id, secret);
  addSheet(workbook, "Кампании", cohort("Когорта даты касания Директа"), [
    column("Дата касания", 16, dayFormat), column("Источник", 14), column("Канал", 12), column("Кампания (UTM)", 26),
    column("ID кампании", 23, "@"), column("ID группы", 23, "@"), column("ID объявления", 23, "@"), column("Модель", 28),
    column("Создано", 13), column("С первым участником", 19), column("Активировано (3 ID)", 20),
    column("Оплачено открыток", 19), column("Оплачено заказов", 18),
    column("Выручка, ₽", 18, moneyFormat), column("Возвраты, ₽", 18, moneyFormat),
    column("Выручка за вычетом возвратов, ₽", 25, moneyFormat), column("Медиана до оплаты, ч", 22, "0.0"),
    column("Открыток в расчёте медианы", 22)
  ], data.campaigns.map((c) => {
    const ids = [directId(c.campaign_id), directId(c.group_id), directId(c.ad_id)];
    return [day(c.day), c.source, c.medium, safeTag(c.campaign, ids), ...ids,
      "Последнее касание Директа", c.created, c.with_participant, c.activated, c.paid, c.paid_orders,
      rub(c.gross), rub(c.refunded), rub(c.gross - c.refunded), c.median_hours, c.median_sample];
  }), { freezeId: true });

  addSheet(workbook, "Страницы", cohort("Активность по дате события  ·  Когорта по дате создания"), [
    column("Дата", 16, dayFormat), column("Страница", 47), column("Просмотры-события", 18),
    column("Нажатия «Пример»", 18), column("Нажатия «Создать»", 18),
    column("Когорта · создано", 18), column("Когорта · с участником", 19),
    column("Когорта · активировано", 22), column("Когорта · оплачено", 19), column("Когорта · выручка, ₽", 23, moneyFormat)
  ], data.pages.map((p) => [day(p.day), p.path ?? "Страница входа неизвестна", p.views, p.examples, p.creates,
    p.created, p.with_participant, p.activated, p.paid, rub(p.gross)]));

  addSheet(workbook, "Открытки", cohort("Когорта создания  ·  Даты в часовом поясе отчёта"), [
    column("ID открытки", 34, "@"), column("Создана", 22, timestampFormat), column("Первый источник", 22),
    column("Первый канал", 17), column("Первая страница", 47), column("ID кампании", 23, "@"),
    column("ID группы", 23, "@"), column("ID объявления", 23, "@"), column("Шаблон", 23), column("Тема", 15),
    column("Повод (код)", 19), column("Сбор открыт", 22, timestampFormat),
    column("Первое приглашение", 22, timestampFormat), column("Первый участник", 22, timestampFormat),
    column("Третий участник", 22, timestampFormat), column("Поздравлений", 16), column("Участников (ID)", 18),
    column("Первый checkout", 22, timestampFormat), column("Первая оплата", 22, timestampFormat),
    column("Оплачено заказов", 19), column("Выручка, ₽", 18, moneyFormat), column("Возвраты, ₽", 18, moneyFormat),
    column("Последний возврат", 22, timestampFormat), column("Вручена", 22, timestampFormat),
    column("Первое открытие ссылки", 24, timestampFormat), column("Качество атрибуции", 32)
  ], data.cards.map((c) => [cardKey(c.id), localTime(c.created_at), safeTag(c.source), safeTag(c.medium), c.path,
    directId(c.campaign_id), directId(c.group_id), directId(c.ad_id),
    c.template_id && isProductTemplateId(c.template_id) ? c.template_id : null,
    safeTag(c.template_theme), occasions.some((o) => o.id === c.occasion) ? c.occasion : null,
    localTime(c.collection_opened_at), localTime(c.first_invitation_at), localTime(c.first_external_participant_at),
    localTime(c.third_external_participant_at), c.submissions, c.identities, localTime(c.checkout_at), localTime(c.paid_at),
    c.paid_orders, rub(c.gross), rub(c.refunded), localTime(c.last_refund_at), localTime(c.delivered_at),
    localTime(c.recipient_first_opened_at), qualityLabels[c.quality] ?? qualityLabels.unknown
  ]), { freezeId: true });

  addSheet(workbook, "Участники", cohort("По открыткам из когорты создания"), [
    column("ID открытки", 34, "@"), column("Всего поздравлений", 20), column("Внешних отправок", 20),
    column("Добавлено вручную", 21), column("Участников (ID)", 20), column("Внешних без ID", 19),
    column("Первый участник", 22, timestampFormat), column("Третий участник", 22, timestampFormat),
    column("Активирована", 17), column("Внешних без проверки /join", 23), column("Полнота данных", 37)
  ], data.cards.map((c) => [cardKey(c.id), c.submissions, c.external, c.manual, c.identities,
    c.missing_id, localTime(c.first_external_participant_at), localTime(c.third_external_participant_at),
    c.third_external_participant_at ? "Да" : c.participation_status === "purged_unavailable" ? "Нет данных" : "Нет",
    c.legacy_external, c.participation_status === "purged_unavailable" ? "Подробности были очищены"
      : c.participation_status === "purged_summary" ? "Агрегат на момент очистки" : "Доступные отправки"
  ]), { freezeId: true });

  const q = data.quality;
  addSheet(workbook, "Качество данных", "Период, полнота и методика сверки", [
    column("Показатель", 52), column("Значение", 32), column("Как читать результат", 86)
  ], [
    ["Начало периода (включительно)", localTime(data.start_at) ?? "Вся история", range.from ? "Календарная дата начала." : "Период из вкладки «Источники»."],
    ["Конец периода (исключая)", localTime(data.end_at), "Для заданного диапазона это начало суток после последней выбранной даты."],
    ["Снимок данных", localTime(data.as_of), "Оплаты и возвраты учитываются к этому моменту, включая операции после конца выбранного периода."],
    ["Часовой пояс", range.zone, "Одинаковый для дат группировки и всех дат книги."],
    ["Модель атрибуции", "Последнее размеченное касание", "Кампании используют последнее размеченное касание Директа до создания. Страницы используют первый вход."],
    ["Создано всего", q.created + q.test_cards, "Реальные и помеченные тестовые открытки за период создания."],
    ["Создано без тестовых", q.created, "Знаменатель показателей покрытия атрибуции."],
    ["Исключено тестовых открыток", q.test_cards, "События без ID открытки невозможно связать с тестовым флагом."],
    ["С известным источником", q.known_source, "Источник первого входа сохранён."],
    ["Без известного источника", q.unknown_source, "Включает случаи, когда известна только страница входа."],
    ["Без истории первого входа", q.missing_first_touch, "Возможны отказ, отсутствие записи или очищенная история. Причины задним числом не различаются."],
    ["С неполной рекламной разметкой", q.incomplete_tags, "Сохранено размеченное касание с неполным набором ID."],
    ["Со всеми ID кампании, группы и объявления", q.complete_tags, "Это полнота разметки URL. Сопоставление с кликом Яндекса не выполнялось."],
    ["Доля с полной рекламной разметкой", q.created ? q.complete_tags / q.created : null, "Доля среди открыток когорты создания без тестовых."],
    ["Внешних поздравлений без ID", q.missing_id, "Сумма по открыткам с доступными сведениями. Технический ID относится к браузеру внутри открытки."],
    ["Открыток без истории участников после очистки", q.unknown_participation, "Подробности были удалены до появления сохраняемого агрегата."],
    ["Доказанных боевых оплат (заказы)", q.proven_orders, "Оплаченная открытка может иметь больше одного заказа."],
    ["Оплат с неизвестным режимом (заказы)", q.unknown_mode_orders, "Исключены из суммы подтверждённой выручки."],
    ["Тестовых оплат (заказы)", q.test_orders, "Исключены из подтверждённых оплат."],
    ["История просмотров", null, "Статистика сохраняется в очищаемой телеметрии. Просмотры не измеряют уникальных посетителей."],
    ["Связь листов", null, "Кампании отбираются по дате касания. Открытки, участники и когорта страниц отбираются по дате создания."],
    ["Расходы, показы, клики и CAC", null, "Сверяются во внешнем отчёте Директа по дате и строковым ID. В книге этих данных нет."],
    ["Возвраты", null, "Учитываются успешные возвраты подтверждённых заказов к дате снимка. Выручка отражает результат когорты."],
    ["Медиана до оплаты", null, "Часы от создания до первой подтверждённой оплаты. Размер выборки указан на листе «Кампании»."]
  ], { wrapLast: true });
  const quality = workbook.getWorksheet("Качество данных")!;
  for (const row of [5, 6, 7]) quality.getCell(`B${row}`).numFmt = timestampFormat;
  quality.getCell("B18").numFmt = "0.0%";
}

function addGiftSheets(workbook: ExcelJS.Workbook, data: GiftAdvertisingExport, dates: WorkbookDates,
  secret: string, localTime: LocalTime, cohort: CohortLabel
) {
  const products = new Map(listPersonalGiftTemplates().map((gift) => [gift.type, gift.marketing.name]));
  const productName = (type: string) => products.get(type) ?? "Тип не определён";
  const dimensions = [
    column("Источник", 20), column("Канал", 16), column("Кампания (UTM)", 24),
    column("ID кампании", 23, "@"), column("Устройство", 19)
  ];
  const deviceLabels: Record<string, string> = { mobile: "Смартфон", tablet: "Планшет", desktop: "Компьютер" };
  const giftTag = (value: string | null, campaignId: string | null = null) =>
    value && /[a-z\d_-]{43}/i.test(value) ? null : safeTag(value, [campaignId]);
  const sourceCells = (row: Pick<GiftAdvertisingExport["visits"][number], "source" | "medium" | "campaign" | "campaign_id" | "device">) => {
    const campaignId = directId(row.campaign_id);
    return [giftTag(row.source), giftTag(row.medium), giftTag(row.campaign, campaignId),
      campaignId, row.device ? deviceLabels[row.device] ?? null : null];
  };
  const adColumns = [column("Поиск / РСЯ", 16), column("Площадка", 31), column("ID объявления", 22, "@"),
    column("ID фразы", 22, "@"), column("ID условия ретаргетинга", 24, "@")];
  const adCells = (row: Pick<GiftAdvertisingExport["visits"][number], "channel" | "placement" | "ad_id" | "phrase_id" | "retargeting_id">) =>
    [row.channel === "search" ? "Поиск" : row.channel === "context" ? "РСЯ" : null, giftTag(row.placement),
      directId(row.ad_id), directId(row.phrase_id), directId(row.retargeting_id)];
  addSheet(workbook, "Источники подарков", cohort("Визиты с согласием на аналитику · дата начала визита"), [
    column("Дата", 16, dayFormat), column("Продукт", 25), ...dimensions,
    column("Записано визитов", 18), column("Открывали демо", 18), column("Нажимали «Создать»", 20), ...adColumns
  ], data.visits.map((v) => [day(v.day), productName(v.product_type), ...sourceCells(v), v.visits, v.demos, v.creates, ...adCells(v)]));

  addSheet(workbook, "Личные подарки", cohort("Коммерческие черновики по дате создания · итоги к дате снимка"), [
    column("ID для сверки", 34, "@"), column("Продукт", 25), column("Создан", 22, timestampFormat), ...dimensions,
    column("Есть данные о заполнении", 22), column("Начато заполнение", 22, timestampFormat),
    column("Готов к оплате", 22, timestampFormat), column("Предпросмотр", 22, timestampFormat),
    column("Посланий на дату снимка", 21), column("Начата оплата", 22, timestampFormat),
    column("Подтверждена оплата", 22, timestampFormat), column("Оплачено заказов", 20),
    column("Выручка до возвратов, ₽", 25, moneyFormat), ...adColumns, column("Первая кампания", 22, "@"),
    column("Первый переход к оплате", 24, timestampFormat), column("Ошибка оплаты", 22, timestampFormat),
    column("Категория ошибки оплаты", 25), column("Первая посадочная страница", 55, "@")
  ], data.gifts.map((g) => [exportKey("gift", g.id, secret), productName(g.product_type),
    localTime(g.created_at), ...sourceCells(g), g.has_facts ? "Да" : "Нет данных", localTime(g.started_at),
    localTime(g.ready_at), localTime(g.previewed_at), g.notes, localTime(g.checkout_at), localTime(g.paid_at),
    g.paid_orders, rub(g.gross), ...adCells(g), directId(g.first_campaign_id),
    localTime(g.checkout_clicked_at), localTime(g.checkout_error_at), g.checkout_error_kind,
    g.first_landing_path && isAdvertisingLanding(g.first_landing_path) ? g.first_landing_path : null]), { freezeId: true });

  addSheet(workbook, "Полнота данных подарков", cohort("Период и правила учёта"), [
    column("Показатель", 38), column("Значение", 28, timestampFormat), column("Как читать результат", 110)
  ], [
    ["Начало периода", localTime(dates.start_at) ?? "Вся история", "Включительно."],
    ["Конец периода", localTime(dates.end_at), "Исключая указанную дату и время."],
    ["Снимок данных", localTime(dates.as_of), "Стадии черновика и оплата учитываются к этому моменту."],
    ["Источники", null, "Используется последнее размеченное касание Директа, при его отсутствии — первый вход. Отсутствие ID кампании не позволяет разделить Поиск и РСЯ."],
    ["Первая посадочная страница", null, "Публичный путь первого входа при наличии согласия. Пустая ячейка означает, что такой путь недоступен."],
    ["Визиты, демо и нажатия", null, "Визиты учитываются после согласия, по идентификатору сессии продукта. Демо и нажатия считаются максимум один раз на визит. Связь действий до создания с конкретным черновиком не сохраняется."],
    ["Коммерческие черновики", null, "Тестовые подарки, контрольные покупки и бесплатные выдачи исключены. Для визитов до создания принадлежность к исключённым подаркам неизвестна."],
    ["Пустые поля", null, "Устройство, источник, стадии заполнения и число посланий могут быть неизвестны. Время стадии не выводится, если событие не зарегистрировано."],
    ["Новые этапы загрузки", null, "Лист «Этапы и ошибки подарков» содержит зарегистрированные события. За период до сбора новые этапы отсутствуют."],
    ["Запросы к страницам", null, "Агрегаты приложения за последние 30 дней. Запросы не равны визитам и посетителям. Пограничный час скользящего периода включён целиком."],
    ["Сверка с Директом", null, "Клики, расходы и рекламные площадки без зафиксированного визита сверяются в Директе. Уникальные посетители доступны в Метрике."]
  ], { wrapLast: true });

  const stages: Record<string,string> = {
    landing: "Вход на посадочную", demo_click: "Клик «Посмотреть пример»", demo_start: "Начата загрузка демо",
    demo_ready: "Первый кадр демо", demo_error: "Ошибка демо", editor_entry: "Вход в редактор",
    editor_ready: "Редактор готов", editor_error: "Ошибка редактора"
  };
  const errors: Record<string,string> = { webgl:"WebGL",resource:"Ресурс",timeout:"Таймаут",
    initialization:"Запуск",draft:"Доступ к черновику" };
  const entryLabels: Record<string,string> = { landing:"Посадочная",demo:"Демо",editor:"Редактор" };
  addSheet(workbook, "Этапы и ошибки подарков", cohort("Зарегистрированные события · час события · когорта визита"), [
    column("Час", 22, timestampFormat), column("Продукт", 25), column("Этап", 29),
    column("Тип входа", 18), column("Категория ошибки", 20), ...dimensions, ...adColumns,
    column("Семейство браузера", 20), column("События", 14), column("Измерено загрузок", 21),
    column("Среднее до кадра, мс", 22, "0")
  ], data.signals.map((s) => [new Date(s.hour + "Z"),productName(s.product_type),stages[s.event] ?? null,
    entryLabels[s.entry_kind ?? ""] ?? null,errors[s.detail] ?? null,...sourceCells(s),...adCells(s),
    s.browser_family,s.entries,s.timed,s.avg_ms]));

  addSheet(workbook, "HTTP-запросы подарков", cohort("Ответы приложения · GET и HEAD · агрегаты за 30 дней"), [
    column("Час", 22, timestampFormat), column("Продукт", 25), column("Страница", 20),
    column("Класс HTTP", 25), column("Запросы", 15), column("Ошибки", 14), column("Редиректы", 15),
    column("Среднее время ответа, мс", 25, "0"), column("Максимум, мс", 20)
  ], data.http.map((h) => [localTime(h.hour_start),productName(h.product_type),entryLabels[h.page],
    h.status_class ? `${h.status_class}xx` : "Без завершённого ответа",h.requests,h.errors,h.redirects,h.avg_ms,h.max_ms]));
}
