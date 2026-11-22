# Релиз рекламной аналитики Slovesto

Проверка от 22 ноября 2026 года. План охватывает этапы A и B, миграцию `0044_advertising_facts.sql`, проверку production и откат web. Команды для production выполняются после отдельного согласования релиза. Сбор `yclid` и ClientID, отправка целей Метрики и очереди офлайн-конверсий остаются выключенными. Описания целей уже есть в [документации XLSX](ADVERTISING_EXPORT.md).

## Переход на новую версию согласия

- Версии согласия и политики обновлены до `2026-11-22`. На разрешённых посадочных браузер повторно запрашивает решение и перечисляет новые категории данных. Пока решения нет, Метрика и запись рекламного касания выключены, а прежняя `slv_first_touch` хранится в браузере в пределах своего срока. При создании открытки Server Action и API сохраняют качество `unknown` без источника из старой cookie. [Версии](../src/lib/legal/versions.ts) · [Политика](../src/app/%28legal%29/privacy/page.tsx)
- После согласия действующая `slv_first_touch` переносится в первый вход с прежним временем и допустимыми значениями. Новый размеченный переход сохраняется отдельно. Старый вход не считается рекламным касанием Директа и не получает ID кампании, группы или объявления. При отказе и отзыве обе аналитические cookie удаляются. Открытки, созданные до миграции, обрабатывает backfill. [Атрибуция](../src/lib/advertising/attribution.ts) · [Server Action](../src/app/home-actions.ts) · [API](../src/app/api/cards/route.ts)

## Перед миграцией

1. Подготовить и проверить точный коммит выпуска. Включить в него файлы A и B, миграцию, зависимости и документацию. В сборочный checkout помещать только проверенный состав. Исходники сезонных ассетов, локальные данные, тестовые дампы и пример XLSX в релиз не включать.
2. На VPS записать фактический коммит, ID запущенного healthy web, ID тегов `capsule-web:current` и `capsule-web:rollback`, состояние PostgreSQL и Caddy. Проверить, что `current` совпадает с running web и отличается от `rollback`. Сохранить исходный rollback в защищённый архив образа или реестр, если его надо восстановить после штатной очистки. Секреты и содержимое env в журнал не переносить.
3. В согласованное окно без параллельного деплоя, backup, retention и долгих транзакций сделать свежую пару резервных копий PostgreSQL и медиа. Зафиксировать точные имена и проверить SHA‑256. Запустить `infra/scripts/verify-backup-restore.sh` с явными путями к паре. Если checkout уже содержит `0044`, скрипту передать `MIN_MIGRATIONS=43` для копии с `0043` и отдельно подтвердить точный список версий. Затем на изолированной копии PostgreSQL 16 прогнать мигратор из кандидата и проверить время, рост диска/WAL, backfill и запуск исходного production-образа с применённой схемой. Локальная PostgreSQL 15.10 проверяла корректность, объём и длительность production подтверждаются на восстановленной копии.
4. Снять контрольные агрегаты по карточкам, участникам, заказам, платёжным событиям и возвратам. Использовать короткие read-only транзакции. Проверить по именам, что в production есть все ожидаемые миграции по `0043`, а ожидающая миграция только `0044`. Согласовать пределы блокировки и длительности по репетиции и метрикам сайта. Непосредственно перед сменой схемы выполнить `bash infra/scripts/deploy-web.sh --check`.
5. Подтвердить цену `CARD_FINAL_PRICE_KOPECKS=39900` или использование значения по умолчанию. Checkout и чек берут сумму заказа из настроек, а страницы и оферта показывают 399 ₽. Расхождение останавливает выпуск. Сохранить действующие режим и ключи Robokassa, чтобы обработать незавершённые заказы. [Репозиторий платежей](../src/lib/payments/repository.ts) · [Оферта](../src/app/%28legal%29/offer/page.tsx)

## Миграция 0044 и выпуск web

`0044` добавляет nullable-поля в `cards`, `contributions`, `payment_attempts`, `payment_orders` и функцию классификации старого checkout. Backfill восстанавливает первый вход из сохранившейся телеметрии, первого и третьего участника по различимым ID и режим оплаты по обработанным событиям Robokassa со связанными успешными попытками. Оплаченные заказы без достаточного доказательства получают `unknown`. Старые рекламные ID и время копирования приглашения при отсутствии доказательства остаются пустыми.

DDL и backfill идут в одной транзакции с записью в `schema_migrations`. Блокировки `ALTER TABLE` держатся до коммита. Выполнить мигратор отдельно, пока предыдущий web работает. Это позволяет ограничить ожидание блокировки и проверить схему до замены контейнера. Пример запуска из согласованного checkout на VPS с типовым env-файлом приведён ниже. Значения таймаутов в примере заменяются согласованными после репетиции.

```bash
export PROD_ENV_FILE="$(realpath "${PROD_ENV_FILE:-.env.production}")"
compose=(docker compose -f docker-compose.prod.yml --env-file "$PROD_ENV_FILE")
(
  set -euo pipefail
  mkdir -p .deploy
  exec 9>.deploy/web.lock
  flock -n 9
  "${compose[@]}" build web
  candidate="$(docker image inspect --format '{{.Id}}' capsule-web:latest)"
  docker run --rm --network none --entrypoint sha256sum "$candidate" \
    /app/migrations/0044_advertising_facts.sql
  "${compose[@]}" run --rm --no-deps \
    -e 'PGOPTIONS=-c lock_timeout=5s -c statement_timeout=120s' \
    web npm run db:migrate
)
```

Ожидается один `apply 0044_advertising_facts.sql`, затем `migrations complete`. Сверить хеш SQL с коммитом, запись миграции, четыре набора колонок и агрегаты backfill. При ошибке, таймауте, неожиданной миграции или несогласованных агрегатах остановиться до замены web. Если соединение оборвалось, сначала выяснить по `schema_migrations` и колонкам, был ли коммит. Сохранить время завершения миграции и время старта нового web. Записи между этими моментами мог создать прежний код, который не заполняет новые поля.

После проверки схемы запустить `bash infra/scripts/deploy-web.sh` из того же checkout, после освобождения ручного lock. Штатный скрипт собирает и заменяет только web, проверяет Docker и публичный health, затем обновляет стабильные теги. При старте web должен появиться `skip 0044_advertising_facts.sql`. Подтвердить `DEPLOY_OK`, совпадение running image с `current` и совпадение `rollback` с сохранённым исходным ID.

## Проверки на production

| Область | Проверка и критерий |
| --- | --- |
| HTTP и стабильность | `/api/health` возвращает `200` и `database=ready`. Проверить `/`, `/example`, `/create`, `/manage/new`, `/privacy`, пять SEO-посадочных, sitemap, HTTPS и редирект www. Сравнить 5xx и задержки с предрелизным уровнем. Просмотреть ошибки web, PostgreSQL, учёта платежей и retention. Повторить проверку после следующего штатного цикла backup и retention. |
| Атрибуция и согласие | В браузере с прежним решением и прежней `slv_first_touch` убедиться, что показан новый запрос и до выбора счётчик и новая рекламная cookie отсутствуют. Проверить принятие, прямой вход после размеченного, отказ и отзыв. После принятия сравнить первоначальный путь и дату в первом входе и новые рекламные ID в отдельном касании. Метрика запускается только на разрешённых публичных страницах, без query в отправленном адресе. Контроль сети и cookie проводить без записи тестовых просмотров в production. Создание через Server Action и API с проверкой снимка выполнять на изолированной копии. |
| Факты и оплата | Сверить агрегаты для одинаковых границ и среза времени до и после миграции. Проверить полноту первого входа, ID кампаний, первый и третий различимый ID, отсутствие `third_external_participant_at < first_external_participant_at`, распределение `live/test/unknown`, суммы gross и успешных возвратов. По журналам наблюдать штатные ResultURL и новые заказы. Реальные списания, ручный повтор ResultURL, возврат, отправку письма и принудительный retention из smoke исключить. |
| Доступ к XLSX | В `Аналитика → Источники` проверить 7 и 30 дней и короткий календарный диапазон. Анонимный GET к `/api/admin/advertising-export` возвращает `401`, роль без права выгрузки получает `403`. Одно согласованное скачивание администратором возвращает `200`, XLSX, `private, no-store` и создаёт одну запись `analytics.advertising_export`. Открыть пять листов, проверить строковые ID, совпадающий обезличенный ID карточки и участника, отсутствие личных данных, приватных ссылок и формул. Проверочную книгу держать в защищённом рабочем контуре. |
| Сверка XLSX | Взять начало, исключительную верхнюю границу, зону и момент формирования из листа «Качество данных». В PostgreSQL сравнить две когорты по отдельности. У «Кампаний» дата последнего размеченного касания Директа, у «Открыток» и «Участников» дата создания. У «Страниц» просмотры и CTA по дате события, результаты карточек по дате создания и первому входу. Учитывать поздние результаты до момента формирования, исключить `cards.is_test` и брать только подтверждённые боевые заказы. Сравнить число оплаченных открыток и заказов, gross, возвраты со статусом `SUCCEEDED`, net в копейках и счётчики участников. Текущий экран аналитики берёт возвраты из `payment_orders.total_refunded_amount`, поэтому источником сверки XLSX являются операции `payment_refunds`. |

Минимальная проверка схемы после миграции. Для контрольных агрегатов использовать отдельную сессию с ограничением времени и только агрегированные результаты. Правила включения заказов описаны рядом с [SQL выгрузки](../src/lib/advertising/export-data.ts) и [предикатом подтверждённой оплаты](../src/lib/payments/analytics.ts).

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
SELECT version, applied_at
FROM schema_migrations
WHERE version LIKE '0043_%' OR version = '0044_advertising_facts.sql'
ORDER BY version;

SELECT table_name, count(*) AS added_columns
FROM information_schema.columns
WHERE table_schema = 'public' AND (table_name, column_name) IN (
  ('cards', 'advertising_attribution'), ('cards', 'advertising_attribution_at'),
  ('cards', 'first_invitation_at'), ('cards', 'first_invitation_method'),
  ('cards', 'first_external_participant_at'), ('cards', 'third_external_participant_at'),
  ('cards', 'purged_participation_counts'), ('contributions', 'join_origin_verified'),
  ('payment_attempts', 'checkout_mode'), ('payment_orders', 'confirmed_payment_mode'),
  ('payment_orders', 'provider_confirmed_at')
)
GROUP BY table_name
ORDER BY table_name;
COMMIT;
```

Ожидаются одна запись `0044_advertising_facts.sql` и число колонок `cards=7`, `contributions=1`, `payment_attempts=1`, `payment_orders=2`.

Для финансовой сверки передать в `psql` переменные `start_at`, `end_at` и `as_of`. Точные границы периода хранятся в `object_id` записи аудита в виде `зона|начало|конец`, а `as_of` содержится в свойстве книги `dcterms:created` в UTC. На листе «Качество данных» время показано в выбранной зоне с точностью до секунды. Для всей истории `start_at` передать пустым. Запрос возвращает суммы в копейках для обеих когорт. В Excel сравнивать с итогами листов «Кампании» и «Открытки» после перевода рублей в копейки.

```sql
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SET LOCAL statement_timeout = '10s';
WITH bounds AS (
  SELECT NULLIF(:'start_at', '')::timestamptz AS start_at,
         :'end_at'::timestamptz AS end_at, :'as_of'::timestamptz AS as_of
), eligible AS (
  SELECT c.id, c.created_at, b.*,
         CASE WHEN t->>'utm_source' = 'yandex' AND t->>'utm_medium' = 'cpc'
           AND t->>'at' ~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}[.][0-9]{3}Z$'
           THEN (t->>'at')::timestamptz END AS touch_at
  FROM cards c CROSS JOIN bounds b
  CROSS JOIN LATERAL (SELECT c.advertising_attribution->'advertisingTouch' AS t) touch
  WHERE NOT c.is_test AND c.created_at <= b.as_of
    AND (b.start_at IS NULL OR c.created_at >= b.start_at)
), cohort_cards AS (
  SELECT c.id, cohort.name FROM eligible c
  CROSS JOIN LATERAL (VALUES
    ('creation', c.created_at < c.end_at),
    ('campaign', c.touch_at < c.end_at
      AND (c.start_at IS NULL OR c.touch_at >= c.start_at)
      AND c.touch_at BETWEEN c.created_at - interval '365 days' AND c.created_at)
  ) cohort(name, included)
  WHERE cohort.included
), proven AS (
  SELECT o.id, o.card_id, o.payable_amount, b.as_of
  FROM payment_orders o CROSS JOIN bounds b
  WHERE o.currency = 'RUB' AND o.paid_at <= b.as_of
    AND EXISTS (SELECT 1 FROM cohort_cards c WHERE c.id = o.card_id)
    AND (
      (o.provider = 'robokassa' AND o.confirmed_payment_mode = 'live'
        AND o.provider_confirmed_at <= b.as_of)
      OR (o.confirmed_payment_mode IS NULL AND EXISTS (
        SELECT 1 FROM payment_events e JOIN payment_attempts a
          ON a.id = e.attempt_id AND a.order_id = o.id
        WHERE e.order_id = o.id AND e.provider = 'robokassa'
          AND e.event_type = 'payment_succeeded' AND e.processed_at <= b.as_of
          AND a.provider = 'robokassa' AND a.status = 'SUCCEEDED'
          AND robokassa_legacy_payment_mode(a.confirmation_url,
            a.provider_payload->'result'->>'IsTest', e.payload->>'IsTest') = 'live'
      ))
    )
)
SELECT cohorts.name, count(DISTINCT c.id) AS cards,
       count(DISTINCT p.card_id) AS paid_cards, count(p.id) AS paid_orders,
       COALESCE(sum(p.payable_amount), 0) AS gross,
       COALESCE(sum(r.amount), 0) AS refunded,
       COALESCE(sum(p.payable_amount), 0) - COALESCE(sum(r.amount), 0) AS net
FROM (VALUES ('creation'), ('campaign')) cohorts(name)
LEFT JOIN cohort_cards c ON c.name = cohorts.name
LEFT JOIN proven p ON p.card_id = c.id
LEFT JOIN LATERAL (
  SELECT sum(amount) AS amount FROM payment_refunds
  WHERE order_id = p.id AND status = 'SUCCEEDED' AND completed_at <= p.as_of
) r ON true
GROUP BY cohorts.name
ORDER BY cohorts.name;
COMMIT;
```

## Остановка и откат

| Состояние | Действие |
| --- | --- |
| Миграция прервана до коммита | Проверить, что запись `0044` и новые колонки отсутствуют, исходный web healthy. Сохранить код ошибки и причину. Повторять после устранения причины и проверки нагрузки. |
| Миграция закоммичена, исходный web ещё healthy | Оставить исходный web и схему с `0044`. Если продолжение отложено, зафиксировать начало окна работы старого кода на новой схеме. |
| Новый web запущен, проверки не прошли | При недоступности, массовых 5xx, регрессии создания, оплаты или подтверждённой утечке остановить выпуск. Штатный скрипт сообщает ошибку без автоматического возврата контейнера. Под lock восстановить сохранённый ID исходного web. До ротации он обычно указан в `current`, после ротации в `rollback`. Проверить ID напрямую. |
| Подтверждена порча данных | Остановить записи, сохранить аварийный снимок и журналы, установить момент повреждения и оценить потерю новых операций при восстановлении. Восстанавливать PostgreSQL и связанные медиа только по отдельно согласованному плану из проверенной пары. |

Команды ручного возврата web после утверждения отката. `PREVIOUS_WEB_IMAGE_ID` передать из записи о предрелизном running image. Пара переменных `PROD_ENV_FILE` и `compose` должна быть задана как при миграции.

```bash
(
  set -euo pipefail
  : "${PREVIOUS_WEB_IMAGE_ID:?set verified pre-release image ID}"
  mkdir -p .deploy
  exec 9>.deploy/web.lock
  flock -n 9
  test "$(docker image inspect --format '{{.Id}}' "$PREVIOUS_WEB_IMAGE_ID")" \
    = "$PREVIOUS_WEB_IMAGE_ID"
  docker image tag "$PREVIOUS_WEB_IMAGE_ID" capsule-web:latest
  "${compose[@]}" up -d --no-deps --no-build web
)
```

Проверить running image ID, Docker/public health и прежний пользовательский сценарий. После подтверждения под тем же lock привести `current` к восстановленному healthy web и `rollback` к другой подтверждённой рабочей версии. При необходимости загрузить заранее сохранённый исходный rollback. Очистку образов и следующий релиз возобновлять после восстановления этих двух разных тегов.

При обычном откате web запись `0044`, её колонки, PostgreSQL, тома Caddy, uploads и public-share media сохраняются. Старый код обслуживает существующие карточки, новые поля у его записей могут оставаться пустыми. Зафиксировать окно работы прежнего web и затем проверить восстановимость фактов за это окно до окончания retention. Массовый backfill за этот промежуток требует отдельной сверки доступных доказательств. После стабилизации сохранить новую backup-пару и проверить её восстановление.

Предыдущая версия web проверяет прежние версии согласия и политики. При возврате проверить поведение её баннера и счётчика в новом профиле и с решением версии `2026-11-22`. При повторном выпуске снова проверить оба пути создания с актуальным согласием.

## Результаты локальной проверки

- Полный прогон Vitest — 1228 пройдено, 31 пропущен штатными условиями. Изолированные PostgreSQL-прогоны — 23 проверки этапа A и админской аналитики, 3 проверки этапа B. Сборка и typecheck прошли. Lint завершился с пятью предупреждениями в отчёте coverage и существующем блоке публичного скачивания. `npm audit --omit=dev` сообщил 0 уязвимостей.
- В браузере прежнее согласие вызвало новый запрос. До ответа Server Action и API сохранили `unknown`, после ответа оба записали исходный путь и время первого входа. Повторный прямой визит сохранил новое рекламное касание. После отказа и отзыва обе аналитические cookie удалились. Тестовые значения `yclid` и ClientID в снимок не попали.
- На восстановленной копии `0043` блокировка `cards` дала `55P03`, после чего не осталось ни маркера, ни новых полей. После снятия блокировки штатный мигратор применил `0044`, а повторный запуск её пропустил. Backfill восстановил один исторический первый вход, даты первого и третьего различимых участников с дубликатом и пропуском ID, а также распределил четыре заказа как один `live`, один `test` и два `unknown`.
- Предыдущая сборка `579d36c`, которая отличается от последнего задокументированного production-коммита `130e1bc` только документацией, запустилась на этой схеме. Health, `/example`, создание черновика и открытие существующей карточки с гостевым доступом прошли. Маркер `0044` и атрибуция ранее записанных карточек сохранились. Черновик прежнего web получил `NULL` в новом поле. Браузер с решением версии `2026-11-22` увидел запрос прежней версии, счётчик до ответа отсутствовал.
- Этап A сохранил источник, первое приглашение, активацию и подтверждённую оплату после обоих проходов retention. Локальная проверка подписанного callback включала повтор обработки и старый checkout без заполненного `checkout_mode`.
- Этап B сверил книгу из пяти листов с независимыми SQL-суммами на синтетике. Когорта кампаний дала 1297 ₽ gross, 100 ₽ возвратов и 1197 ₽ net. Когорта создания дала 898 ₽, 100 ₽ и 798 ₽. Разница в 399 ₽ приходится на открытку, созданную после окончания окна её рекламного касания. В браузере администратор скачал книгу через кнопку на вкладке «Источники», и PostgreSQL записал одну строку аудита.

[Основной runbook](DEPLOY_RUNBOOK_2026-07-06.md) · [Инфраструктурные заметки](VPS_DEPLOYMENT_NOTES.md) · [Правила выгрузки](ADVERTISING_EXPORT.md)
