// IDs match index.html, including bundles that are sold under the outfit's own name.
const fields = ['brItems', 'tracks', 'instruments', 'cars', 'legoKits', 'beans'];
const normal = value => String(value ?? '').normalize('NFKC').trim().toLowerCase().replace(/\s+/g, ' ');
const aliases = {character_kneelreedy: 'danny phantom', character_fearcatch: 'sam'};
const nameOf = part => part?.name || part?.title;
const formatTime = new Intl.DateTimeFormat('ru-RU', {
  timeZone: 'Europe/Moscow', day:'numeric', month:'long', hour:'2-digit', minute:'2-digit'
});

export function offersFor(ru, en, now) {
  const today = new Date(now).toISOString().slice(0, 10);
  if (ru?.date?.slice(0, 10) !== today || !ru.entries?.length) throw Error('Shop not current');
  const translations = new Map((en?.entries ?? []).map(e => [e.offerId, e]));
  const offers = new Map();
  function add(key, offer) {
    const old = offers.get(key);
    if (!old || (old.included && !offer.included) ||
        (old.included === offer.included && offer.price < old.price)) offers.set(key, offer);
  }
  for (const e of ru.entries) {
    if (!e.offerId || !(e.finalPrice > 0) || Date.parse(e.inDate) > now || Date.parse(e.outDate) <= now) continue;
    const parts = fields.flatMap(f => e[f] ?? []).filter(i => i.id && nameOf(i));
    const [main,...extras] = parts;
    const translated = translations.get(e.offerId);
    const english = fields.flatMap(f => translated?.[f] ?? []).find(i => i.id === main?.id);
    const named = (label, part) => label && part && (normal(label) === normal(nameOf(part)) ||
      normal(label) === aliases[normal(part.id)]);
    const bundle = !main || (e.bundle && (extras.some(i => i.type?.value === 'outfit' && i.id !== main.id) ||
      !(named(e.bundle.name,main) || named(translated?.bundle?.name,english))));
    const key = bundle ? 'offer:' + normal(e.newDisplayAsset?.id || e.newDisplayAssetPath || e.offerId)
                       : 'item:' + normal(main.id);
    const offer = {price:e.finalPrice, start:Date.parse(e.inDate), end:Date.parse(e.outDate),
      name:e.bundle?.name || nameOf(main), included:false};
    if (!offer.name) continue;
    add(key, offer);
    for (const part of parts) {
      const id = 'item:' + normal(part.id);
      if (id !== key) add(id, {...offer, name:nameOf(part), included:true, pack:offer.name});
    }
  }
  if (!offers.size) throw Error('Empty shop');
  return offers;
}

export const home = 'https://cool3ma.github.io/nutella-shop/';
export const savedUrl = home + '#saved';
export const menu = [
  ['status','Что сейчас отслеживается'],
  ['stop','Приостановить уведомления'],
  ['resume','Возобновить уведомления'],
  ['help','Как подключить избранное']
].map(([command,description])=>({command,description}));
const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const noun = new Intl.PluralRules('ru');
const count = n => n + ' ' + ({one:'предмет',few:'предмета',many:'предметов'}[noun.select(n)] ?? 'предметов');
export const validKey = key => typeof key === 'string' && /^(item|offer):[a-z0-9._:/-]{1,250}$/.test(key);
export const invalidLink = 'Не удалось подключить избранное. Открой сайт в том браузере, где ты сохранил предметы, и нажми «Подключить» ещё раз.';
const help = `<b>Когда любимый скин вернётся в магазин?</b>

Напишу, когда предмет появится в магазине Fortnite. Укажу цену и срок продажи. Если доступен только комплект, отмечу это отдельно.

<b>Как подключить</b>
1. Открой «Избранное» в браузере, где ты сохранял предметы.
2. Нажми «Подключить», затем «Открыть @NutellaTracker_bot» именно на сайте.
3. Нажми «Старт» в открывшемся чате. Я отвечу «Избранное подключено».

Дальше достаточно нажимать ♡ на сайте. Проверяю магазин и сообщения примерно раз в 15 минут.`;
export function status(user) {
  if (!user.keys.length && !user.link) return '<b>Избранное не подключено</b>\n\n' + help;
  const title = user.paused ? 'Уведомления на паузе' : user.link ? 'Избранное подключено' : 'Автосинхронизация пока не подключена';
  const list = user.keys.length ? (user.paused ? 'В списке ' : 'Отслеживаю ') + count(user.keys.length) + '.' : 'Список пуст. Добавь предмет на сайте, нажав ♡.';
  const source = user.link ? 'Список обновляется автоматически. Когда предмет появится в магазине, напишу сюда.' :
    'Сейчас отслеживаю список из сообщения. Для автосинхронизации нажми «Подключить» в избранном на сайте.';
  return '<b>' + title + '</b>\n' + list + (user.paused ? '' : '\n\n' + source) + '\n\n' +
    (user.paused ? '/resume — возобновить' : '/stop — поставить на паузу');
}
export function replaceList(user,keys) {
  user.keys = [...new Set(keys)];
  user.active = Object.fromEntries(user.keys.filter(k=>user.active[k]).map(k=>[k,user.active[k]]));
}
export function command(user, text) {
  const [cmd,...args] = text.trim().toLowerCase().split(/\s+/);
  if (cmd === '/help') return help;
  if (cmd === '/start') return user.link ? status(user) + '\n/help — как подключить другой браузер' : help;
  if (cmd === '/status') return status(user);
  if (cmd === '/stop' || cmd === '/resume') {
    if (!user.keys.length && !user.link) return 'Пока нет подписки. Нажми /help, чтобы подключить избранное.';
    user.paused = cmd === '/stop';
    return user.paused ? '<b>Уведомления на паузе</b>\nСписок сохранён. Чтобы снова получать сообщения, нажми /resume.' : status(user);
  }
  if (!['/sync','/add'].includes(cmd)) return 'Не узнал команду.\n\n/status — проверить подписку\n/help — подключить избранное';
  if (user.link) return 'Автосинхронизация уже включена. Меняй избранное прямо на сайте.';
  if (!args.length || args.some(k=>!validKey(k))) return 'Не получилось прочитать список. Подключи избранное на сайте через кнопку «Подключить».';
  const keys = [...new Set(cmd === '/sync' ? args : user.keys.concat(args))];
  if (keys.length > 500) return 'В список помещается 500 предметов. Предыдущий список сохранён.';
  replaceList(user,keys);
  user.paused = false;
  return status(user);
}

export function changes(user, offers, now) {
  const lines = [];
  const active = {};
  for (const key of user.keys) {
    const offer = offers.get(key);
    if (!offer) continue;
    const old = user.active[key];
    const fresh = !old || offer.start > old.at || (old.included && !offer.included);
    active[key] = fresh || old.included !== offer.included ? {at:now, included:offer.included} : old;
    if (!fresh) continue;
    const price = '<b>' + offer.price.toLocaleString('ru-RU') + ' В-баксов</b>';
    const until = Number.isFinite(offer.end) ? '\nВ продаже до ' + formatTime.format(offer.end) + ' МСК' : '';
    const where = offer.included ? 'Только в комплекте «' + escape(offer.pack) + '»\nЦена комплекта — ' : '';
    lines.push('<b>' + escape(offer.name) + '</b>\n' + where + price + until);
  }
  const messages = [];
  let body = '';
  for (const line of lines) {
    if (body && body.length + line.length > 3600) { messages.push(body); body = ''; }
    body += '\n\n' + line;
  }
  if (body) messages.push(body);
  return {active, messages:messages.map(m => '♥  Избранное уже в магазине' + m)};
}
