# nuckty

> **Все генераторы статических сайтов плохи. Этот просто чуть менее плох.**
>
> *(по мотивам mutt: «All mail clients suck. This one just sucks less.»)*

nuckty — генератор статических сайтов для документации и контентных проектов. Он объединяет шаблонизатор BEMJSON → HTML, программируемый конвейер сборки и таргеты для нескольких сайтов в одном репозитории. Результат включает заранее сжатые файлы и сгенерированную конфигурацию nginx и Apache. Его можно опубликовать по FTP на совместимом виртуальном хостинге.

Ядро предоставляет `nuckty build [target]`. Локальный просмотр, валидация, публикация и библиотеки блоков добавляются расширениями. В ядре нет блоков и страниц; каждый сайт регистрирует обработчик документа из стандартного расширения root или собственной реализации.

**Исходники документации:** [руководство для начала работы на русском](https://github.com/nuckty/nuckty/blob/main/docs/how/start.ru.md) · [английское руководство](https://github.com/nuckty/nuckty/blob/main/docs/how/start.md). Сайты документации: [nuckty.ru](https://nuckty.ru) (русский) · [nuckty.com](https://nuckty.com) (английский).

## Экосистема

| Пакет или каталог | Роль |
|---|---|
| [`@nuckty/core`](https://github.com/nuckty/nuckty/tree/main/packages/core) | **Ядро** — движок `nuckty build`. Этот пакет. |
| [`@nuckty/ext-block-gallery`](https://github.com/nuckty/nuckty/tree/main/packages/ext-block-gallery) | Галерея изображений с лайтбоксом (`:::gallery`). |
| [`@nuckty/ext-block-grid`](https://github.com/nuckty/nuckty/tree/main/packages/ext-block-grid) | Адаптивная многоколоночная сетка (`:::grid`). |
| [`@nuckty/ext-block-root`](https://github.com/nuckty/nuckty/tree/main/packages/ext-block-root) | Блок-обёртка страницы (`root`). |
| [`@nuckty/ext-command-content-external`](https://github.com/nuckty/nuckty/tree/main/packages/ext-command-content-external) | Подготовка внешних репозиториев контента. |
| [`@nuckty/ext-command-convert-images`](https://github.com/nuckty/nuckty/tree/main/packages/ext-command-convert-images) | Подготовка вариантов AVIF/WebP. |
| [`@nuckty/ext-command-deploy-ftp`](https://github.com/nuckty/nuckty/tree/main/packages/ext-command-deploy-ftp) | Публикация по FTP/FTPS с синхронизацией по манифесту. |
| [`@nuckty/ext-command-serve`](https://github.com/nuckty/nuckty/tree/main/packages/ext-command-serve) | Локальный просмотр: `nuckty serve` и `nuckty stop` (nginx). |
| [`@nuckty/ext-command-validate-vnu`](https://github.com/nuckty/nuckty/tree/main/packages/ext-command-validate-vnu) | Проверка HTML через W3C Nu Html Checker (JVM). |
| [`@nuckty/ext-markdown-typography-ru`](https://github.com/nuckty/nuckty/tree/main/packages/ext-markdown-typography-ru) | Русская типографика. |
| [`@nuckty/ext-markdown-video`](https://github.com/nuckty/nuckty/tree/main/packages/ext-markdown-video) | Видео в Markdown. |
| [`codestyle`](https://github.com/nuckty/nuckty/tree/main/codestyle) | Общие правила кода и документации. |
| [`demo`](https://github.com/nuckty/nuckty/tree/main/demo) | Витрина возможностей, собранная из официальных пакетов. |
| [`docs`](https://github.com/nuckty/nuckty/tree/main/docs) | Исходный контент сайта документации. |

Официальные расширения следуют соглашению `@nuckty/ext-<тип>-<имя>`, где тип — один из `pipeline`, `markdown`, `block`, `command`, `document`. Имя пакета читается прямо из его URL в документации: `/ext/block/root` → `@nuckty/ext-block-root`.

Сторонние расширения могут использовать любое npm-имя, включая scope автора; укажите полное имя пакета в `ext`. Официальная организация владеет `@nuckty/core` и `@nuckty/ext-*`; команда CLI называется `nuckty`.

## Требования

- **Node.js 24.x начиная с 24.12.0, 25.x начиная с 25.2.0 или 26 и новее**
- **npm** или совместимый менеджер пакетов

CLI сам загружает конфигурацию на TypeScript. Отдельная установка TypeScript нужна для разработки и проверки типов пакетов, а не для сборки сайта-потребителя. Расширения и модули шаблонов используют ESM.

Для предпросмотра в браузере импортируйте `Templates`, `render` и `renderToHtml` из `@nuckty/core/browser`. Эта скомпилированная точка входа содержит чистый рендерер; команды сборки и Node API контекста шаблонов остаются в `@nuckty/core`.

## Сборка одного документа в Node.js

Фоновая задача может собрать отчёт без сайта и сервера. Создайте один экземпляр движка на рабочий процесс и передавайте ему новое дерево для каждого отчёта. Здесь достаточно стандартных шаблонов Markdown:

```js
import { writeFile } from 'node:fs/promises';
import { createRenderer, encode } from '@nuckty/core';

const renderer = await createRenderer(() => {});
const html = renderer.renderDocument({
    block: 'article', elem: 'heading', elemMods: { level: '1' }, content: 'Sales & returns',
});
await writeFile('report.html', html);
await writeFile('report.html.gz', await encode(Buffer.from(html), 'gzip'));
```

npm устанавливает зависимости ядра как обычно. В этом примере Node.js не загружает сторонние пакеты и нативные дополнения. Для разбора Markdown вызовите `createMarkdown()` из `@nuckty/core`: при первом вызове функция синхронно загрузит парсер.

Для сайта сначала подготовьте ресурсы и шаблоны через `resolveDocumentPlan` и `prepareDocument` из `@nuckty/core`. [Пример для рабочего процесса](https://github.com/nuckty/nuckty/blob/main/docs/how/pipeline.ru.md) показывает, как подключить свои шаблоны и найти файл по URL. Не открывайте доступ к каталогу сборки целиком.

## Границы доверия

Конфигурация сборки, расширения, шаблоны блоков и авторы Markdown считаются доверенными. Расширения работают с правами процесса сборки. Исходный HTML в Markdown и BEMJSON `raw` сохраняются; схемы URL в Markdown не фильтруются. Очищайте недоверенный контент до сборки: одного экранирования текста и атрибутов недостаточно.

Хеши используют усечённый MD5 для имён файлов и обнаружения изменений, а не для аутентификации. Публикуйте неизменяемый артефакт. Apache требует модулей и разрешений `.htaccess`, описанных в руководстве по хостингу; локальный nginx не доказывает корректность настройки удалённого сервера.

Лицензия MIT проекта относится к его собственному коду. Установленные зависимости сохраняют свои лицензии, в том числе Lightning CSS (MPL-2.0) и нативный libvips в sharp (LGPL-3.0-or-later). При распространении этих зависимостей сохраняйте применимые уведомления и выполняйте условия исходных проектов.

## Выпуски

Все официальные пакеты находятся в [монорепозитории nuckty](https://github.com/nuckty/nuckty) и выпускаются вместе с одной версией. После публикации workflow выпуска проверяет пакеты из публичного реестра, выкладывает демо и обновляет сайт. См. [историю изменений](https://github.com/nuckty/nuckty/blob/main/CHANGELOG.ru.md) и [порядок выпуска](https://github.com/nuckty/nuckty/blob/main/RELEASE.md).

## Лицензия

MIT — см. [LICENSE](LICENSE).
