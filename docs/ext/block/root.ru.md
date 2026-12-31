# @nuckty/ext-block-root

[Обёртка документа HTML](../../out/html.ru.md) — блок `root`, который оборачивает содержимое в `<html>`, `<head>` и `<body>`. Для сборки нужен обработчик документа; этот пакет предоставляет стандартный обработчик и шаблон root. Потребитель может зарегистрировать собственный обработчик вместо него.

При [статической сборке](../../out/hosting.ru.md) с `host` блок добавляет `rel=canonical`. На странице `/404` нет canonical, hreflang и общих бандлов.

## Тип

[block](../../how/ext/block.ru.md) и [document](../../how/ext/document.ru.md) — добавляет уровень с `root` и стандартный обработчик документа.

## Что делает

Блок `root` использует режим [`wrap`](../../how/templates.ru.md), чтобы обернуть страницу в документ HTML:

```ts
block<{ lang?: string }>('root').wrap((n) => ({
    tag: 'html',
    attrs: { lang: n.props?.lang ?? 'en' },
    content: [
        { tag: 'head', content: [/* meta, title, link */] },
        { tag: 'body', content: n.content ?? null },
    ],
}));
```

## Контракт root и page

Это расширение предоставляет `root`, внешнюю обёртку. Автор сайта может структурировать её содержимое собственными блоками `page*`:

- `root` — внешний уровень, его даёт это расширение.
- `page`, `page-index`, `page-about` и подобные — пользовательский слой. Имена `page*` остаются за сайтом; nuckty их не занимает.

## Данные страницы в props

Через `n.props` блок получает данные, собранные движком:

- `page` — `{ url, title, ... }` и другие метаданные из [карты сайта](../../how/sitemap.ru.md).
- `lang` — язык текущего [таргета](../../how/targets.ru.md).
- `alternates` — `Map<lang, {url, title, host}>` для [hreflang](../../how/targets.ru.md).

Блок формирует по этим данным заголовок, метаданные, hreflang и ссылки на стили в `<head>`. Бандлы JS он подключает с `defer` после содержимого body.

Регистрация пакета вызывает `env.document.register`: обработчик создаёт root с `DocumentData` в props. Ядро не выбирает имя root из sitemap. `assets` содержит URL бандлов; `target.data` содержит настройки потребителя.

Стандартный root выводит каждый непустой URL из `assets.css` и `assets.js` один раз в порядке добавления; скрипты с `defer` идут после содержимого страницы. Имена бандлов не выводятся из маршрута. Для выбора бандлов по странице нужен собственный обработчик документа или переопределение root.

## Установка

Добавьте пакет в `ext` глобального `config/config-nuckty.ts`. Он регистрирует обработчик документа; прежде чем подключать пакет, удалите регистрацию другого обработчика.

Установите расширение из npm в распакованном [стартовом проекте](../../how/start.ru.md):

```bash
npm install --save-exact @nuckty/ext-block-root@1.0.0-rc.7
```

Подключите расширение в `config-nuckty.ts`:

```ts
import { defineNucktyConfig } from '@nuckty/core';

export default defineNucktyConfig({
    targets: { main: { configDir: 'config/', outDir: 'site/' } },
    ext: ['@nuckty/ext-block-root'],
});
```

И добавьте `root` в bemdecl бандла страницы (например, `blocks/page/page.bemdecl.js`) — движок загрузит шаблон по этой записи.

## Переопределение

Поместите свой `blocks/root/root.nu.ts` на более поздний [уровень](../../how/blocks/levels.ru.md). Движок выберет файл с самого позднего уровня. Так можно задать другую структуру `<head>`, свои мета-теги или счётчики аналитики, не создавая ответвление расширения.
