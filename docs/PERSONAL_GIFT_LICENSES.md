# Реестр лицензий личных подарков Slovesto

## Снежный шар v1

Реестр относится к материалам из манифеста текущей версии. Для новых подарков добавляйте отдельный раздел с парой «тип и версия», назначением каждого файла, источником, условиями коммерческого использования, доказательством и решением о допуске. Зафиксируйте контрольные суммы перед включением в релиз.

[Манифест v1](../gift-runtime/snow-globe/v1/files.json) · [SHA-256 релизных файлов](PERSONAL_GIFT_RELEASE_SHA256.json)

| Материал | Источник и подтверждение | Коммерческое использование и решение |
| --- | --- | --- |
| `assets/spruce-h35-mobile.glb` | Оптимизация второй ели H3.5 из приватной платной генерации по тексту. Выбор записан в `trees.json`, платная генерация и экспорт — в журнале. [Деревья](../gift-runtime/snow-globe/v1/trees.json) · [Журнал Tripo](../tmp/slovesto-3d/snow-globe/credits.tsv) | Условия Paid Content допускают коммерческое использование с учётом прав третьих лиц. Приложить к релизному архиву подтверждение задачи и оригинальный экспорт. [Условия Tripo](https://www.tripo3d.ai/terms) |
| `stage4-snowman.glb`, `stage4-cottage.glb`, `stage4-fawn.glb` | Приватные платные задачи из текста. В архиве указаны IDs `b671cf2e-4252-4c38-8a6b-eda5255ba3e5`, `7de95a8e-4368-41f0-b0da-690116ba8cc1` и `69b5538d-031f-47f6-a207-ec047f7cbfb6`. [Журнал Tripo](../tmp/slovesto-3d/snow-globe/credits.tsv) | Условия Paid Content. Приложить подтверждения задач и исходные экспорты. [Условия Tripo](https://www.tripo3d.ai/terms) |
| Геометрия купола, подставки, подарков, фонаря, рамки и декоративных элементов | Локальные модули сцены, процедурная геометрия и материалы. [Исходники рантайма](../gift-runtime/snow-globe/v1/) | Собственный код проекта. Из библиотечных и вложенных GLB прежних этапов в манифесте фигурируют только четыре модели выше. |
| `dawn-c.webp`, `evening-alpine.webp`, `lighting-walnut.webp` | Фоны и столешница из материалов прототипа. Обе темы используют одну геометрию и текстуру стола. [Отчёт о темах](../tmp/slovesto-3d/snow-globe/REPORT-DAY-NIGHT.md) | Условия ImageGen для созданных материалов. Сохранить исходные изображения и журнал генерации вместе с выпуском. [Условия OpenAI](https://openai.com/policies/terms-of-use/) |
| `stage53-gold.webp`, `stage53-frost.webp`, `stage6-twilight.webp`, `masha-a.webp` | Роспись и пейзаж из ImageGen. Портрет A получен из синтетического референса и утверждён в предыдущем этапе. [Запросы росписи](../tmp/slovesto-3d/snow-globe/references/stage-5-3-imagegen.md) · [Отчёт этапа 6](../tmp/slovesto-3d/snow-globe/REPORT-STAGE-6.md) · [Выбор портрета](SNOW_GLOBE_VISUAL_10_2_1.md) | Условия OpenAI закрепляют права на результат между пользователем и OpenAI в пределах применимого права и с учётом прав на входные материалы. [Условия OpenAI](https://openai.com/policies/terms-of-use/) |
| `stage53-inlay.webp` | Кадрирование верхней левой части золотой росписи `stage53-gold.webp`. Совпадение формы листьев, ветвей и звёзд подтверждено наложением и корреляцией альфа-канала 0,959. [Исходный запрос ImageGen](../tmp/slovesto-3d/snow-globe/references/stage-5-3-imagegen.md) · [Сопоставление](../outputs/personal-gifts-10-3/licenses/inlay-provenance.png) · [Протокол расчёта](../outputs/personal-gifts-10-3/licenses/inlay-provenance.json) | Применимы условия исходной золотой росписи, созданной ImageGen. [Условия OpenAI](https://openai.com/policies/terms-of-use/) |
| `ornament-thumb-1.webp`–`ornament-thumb-7.webp` | Семь кадров утверждённых игрушек из собственной сцены. Координаты захвата и хеши зафиксированы в протоколе. [Происхождение новых кадров](../outputs/personal-gifts-10-3/licenses/thumbnails-provenance.json) | Кадры заменили прежние миниатюры с неподтверждённым происхождением. |
| `media/landscape.webp`, `message.webp`, `personalization.webp`, `dawn.webp`, `evening.webp`, `loading.webp`, `story-poster.webp`, `story.mp4` | Захват утверждённой сцены с собственными и сгенерированными материалами из этого реестра. Портрет синтетический. В ролике использованы фраза B первой игрушки и эффекты G4 готовности, открытия и финала из перечня ниже. [Отчёт и материалы захвата](SNOW_GLOBE_VISUAL_10_2_2.md) | Статичные кадры и видео допущены для витрины. `loading.webp` используется в кабинете дарителя. |
| `audio/phrase-b/*.wav` | Семь утверждённых синтезированных фраз B из прототипа. [Документация интеграции](SNOW_GLOBE_INTEGRATION_10_2.md) | Использовать собственный синтез проекта. Текущие файлы побайтово сохранены. |
| `audio/g4/main_ready.mp3`, `main_open.mp3`, `shake.mp3`, `finale_long.mp3` | Утверждённая композиция проекта, записи Knight Piano, Handchimes и Sleigh Bells из Versilian Community Sample Library. Перечень исходных записей, хеши, раскладка нот и замеры в [протоколе G4](PERSONAL_GIFT_G4_PROVENANCE.json). | CC0 1.0 разрешает коммерческое использование этих записей. В поставке [текст лицензии](../gift-runtime/snow-globe/v1/licenses/vcsl-cc0.txt). Источник закреплён на ревизии [VCSL](https://github.com/sgossner/VCSL/blob/c1ea7bcc3c7309650ab0da9d15c9cd1fbc4a4c7e/LICENSE). |
| `assets/lora-bold.woff2` | Lora Bold и локальный полный текст лицензии. [Уведомление](../gift-runtime/snow-globe/v1/licenses/lora.txt) | SIL OFL 1.1. При распространении сохранять лицензию и уведомления. Основная витрина использует уже подключённый системный шрифт и текущий набор Slovesto. |
| Локальные шрифты общих страниц | Inter, Alumni Sans, PT Sans и Caveat подключены в общей оболочке. [Подключение](../src/app/layout.tsx) · [Лицензии OFL](../public/fonts/) | Сохранять лицензионные файлы сайта. Georgia и Segoe UI используются как системные гарнитуры браузера. |
| `three/build/*`, геометрии, загрузчики и утилиты из `three/examples/jsm` | Three.js r187. [MIT](../gift-runtime/snow-globe/v1/licenses/three.txt) | Сохранять уведомление при распространении. |
| `meshopt_decoder.module.js`, `ktx-parse.module.js`, `zstddec.module.js`, `basis_transcoder.js` и `.wasm` | Meshoptimizer и JS-обёртки MIT, Zstandard BSD-3-Clause, Basis Universal Apache-2.0. [Версии и уведомления](../gift-runtime/snow-globe/v1/licenses/third-party.txt) | Сохранять полные лицензии, авторство и применимые уведомления в релизной поставке. |

## Решение для звука

В сцене используется комплект B и G4. У G4 сохранены ноты, длительность и тайминг утверждённых событий. Громкость отдельных рендеров составляет −24,4 LUFS для готовности главного письма, −21,5 LUFS для открытия, −23,9 LUFS для встряхивания и −22,5 LUFS для финала. Прежний G со смешанным происхождением семплов TimGM6mb и варианты прослушивания убраны из манифеста и дерева рантайма. [Сборка G4](../scripts/render-snow-globe-vcsl-auditions.py)

## Допуск интерактивной сцены

Проверены 95 файлов из релизного манифеста. Включены только перечисленные в нём ресурсы. Оригинальные экспорты четырёх платных моделей хранятся вместе с журналом проекта в локальном архиве. Их SHA-256 приведены ниже для сверки.

| Исходный экспорт | SHA-256 |
| --- | --- |
| `spruce-h35-original.glb` | `60cf463abe81b637c20ecbc505b3624dead14fd9e93e5d9243569221aae922d9` |
| `stage4-snowman-original.glb` | `477c656cbf76b34e3b0844095e376fd04e5919d335d8d4e8ce3ad493d919a5ef` |
| `stage4-cottage-original.glb` | `90d29984cfde5cc3ca01f4138aa6baab041f46425fa68704695b41f3433430c3` |
| `stage4-fawn-original.glb` | `43528e7b146772d722da4dc523016a98cd4e5356c3d05a3824cd76ec00e3532b` |
