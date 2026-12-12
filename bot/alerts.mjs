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
  ['status','Сколько предметов в списке и включены ли уведомления'],
  ['stop','Поставить уведомления на паузу'],
  ['resume','Снова получать уведомления'],
  ['help','Как подключить избранное или сменить браузер']
].map(([command,description])=>({command,description}));
export const profile = {
  short_description:'Напишу, когда предмет из твоего избранного в Nutella Shop появится в магазине Fortnite.',
  description:'Ждёшь возвращения скина в Fortnite? Отметь его сердечком в Nutella Shop и подключи Telegram в разделе «Избранное».\n\nПришлю цену и срок продажи. Если скин можно купить только в комплекте, укажу цену за весь набор.'
};
const escape = s => String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const noun = new Intl.PluralRules('ru');
const count = n => n + ' ' + ({one:'предмет',few:'предмета',many:'предметов'}[noun.select(n)] ?? 'предметов');
export const validKey = key => typeof key === 'string' && /^(item|offer):[a-z0-9._:/-]{1,250}$/.test(key);
export const invalidLink = 'Не удалось подключить избранное по этой ссылке. Открой «Избранное» в своём браузере и нажми «Открыть бота». Если ссылка устарела, сначала нажми «Подключить».';
const timing = 'Новое сердечко сразу сверяю с последними данными магазина. Сам магазин проверяю примерно раз в 15 минут.';
const help = `🔔 <b>Что ты ждёшь в Fortnite?</b>
Отметь предмет сердечком в Nutella Shop. Когда он появится в магазине, пришлю цену и срок продажи. Если доступен только комплект, укажу цену за весь набор.

<b>Как связать сайт с этим чатом</b>
1. Открой «Избранное» в браузере, где ставил сердечки.
2. Нажми «Подключить» → «Открыть бота».
3. Нажми «Старт» в Telegram и дождись подтверждения.

Дальше список обновляется автоматически.

${timing}`;
const linkedHelp = `<b>Как управлять избранным</b>
Меняй список сердечками на сайте. Он обновится автоматически. Держать вкладку открытой для уведомлений не нужно.

<b>Хочешь сменить браузер?</b>
В новом браузере открой «Избранное» → «Подключить» → «Открыть бота» и нажми «Старт». Я переключусь на новый список. Прежний останется в старом браузере.

${timing}`;
export function status(user,cmd = '/status') {
  if (!user.keys.length && !user.link) return 'Избранное пока не подключено. Открой его в браузере, где ставил сердечки, и нажми «Подключить».';
  const list = user.keys.length ? 'В списке ' + count(user.keys.length) + '.' : 'В избранном пока пусто.';
  if (user.paused) return '🔕 <b>Уведомления на паузе</b>\n' + list + '\n\nСписок сохранён. Включишь уведомления — я снова проверю магазин.';
  const hint = !user.link ? 'Слежу за списком из чата. В «Помощи» есть инструкция по подключению сайта.'
    : user.keys.length ? 'Список обновляется автоматически. Когда предмет появится в магазине, пришлю цену и срок продажи.'
    : 'Нажми ♡ на карточке предмета в Nutella Shop. Когда он появится в магазине, я напишу сюда.';
  const title = user.link && cmd === '/start' ? '✅ Избранное подключено' : '🔔 Уведомления включены';
  return '<b>' + title + '</b>\n' + list + '\n\n' + hint;
}
export function listSummary(user,snapshot,now=Date.now()) {
  const heading = '<b>Мой список</b>\n';
  if (!user.keys.length) return heading + 'В избранном пока пусто. Нажми ♡ на карточке предмета в магазине или каталоге.';
  const intro = heading + 'В избранном ' + count(user.keys.length) +
    (user.paused ? ' · на паузе' : ' · уведомления включены');
  if (!snapshot || now-snapshot.checked > 30*60000 ||
      new Date(snapshot.checked).toISOString().slice(0,10) !== new Date(now).toISOString().slice(0,10)) {
    return intro + '\n\nЖду свежие данные магазина. Проверь чуть позже.';
  }
  const offers = new Map(JSON.parse(snapshot.offers));
  const matches = user.keys.map(k=>offers.get(k)).filter(o=>o && (!o.end || o.end > now) && (!o.start || o.start <= now));
  if (!matches.length) return intro + '\n\nСейчас в магазине нет предметов из твоего списка.';
  const lines = matches.slice(0,8).map(o=>escape(o.name.slice(0,100)) + ' — ' +
    (o.included ? 'только в комплекте за ' : '') + o.price.toLocaleString('ru-RU') + ' В-баксов');
  if (matches.length > lines.length) lines.push('И ещё ' + count(matches.length - lines.length));
  return intro + '\n\n<b>Сейчас в магазине</b>\n' + lines.join('\n');
}
export function replaceList(user,keys) {
  user.keys = [...new Set(keys)];
  user.active = Object.fromEntries(user.keys.filter(k=>user.active[k]).map(k=>[k,user.active[k]]));
}
export function command(user, text) {
  const [cmd,...args] = text.trim().toLowerCase().split(/\s+/);
  if (cmd === '/help') return user.link ? linkedHelp : help;
  if (cmd === '/start') return user.link || user.keys.length ? status(user,cmd) : help;
  if (cmd === '/status') return status(user);
  if (cmd === '/stop' || cmd === '/resume') {
    if (!user.keys.length && !user.link) return status(user);
    user.paused = cmd === '/stop';
    return status(user,cmd);
  }
  if (!['/sync','/add'].includes(cmd)) return status(user);
  if (user.link) return 'Список уже связан с сайтом. Просто добавь или убери сердечко на карточке.';
  if (!args.length || args.some(k=>!validKey(k))) return 'Не смог прочитать список. Подключи избранное через сайт.';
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
    const until = Number.isFinite(offer.end) ? '\nВ продаже до ' + formatTime.format(offer.end).replace(' в ', ', ') + ' МСК' : '';
    const pack = offer.pack === offer.name ? 'Весь комплект' : 'Комплект «' + escape(offer.pack) + '»';
    const where = offer.included ? 'Отдельно не продаётся.\n' + pack + ' — ' : '';
    const name = '<b>' + escape(offer.name) + '</b>';
    const separate = old?.included && !offer.included;
    lines.push({name,separate,details:where + price + until});
  }
  if (lines.length === 1) {
    const {name,separate,details} = lines[0];
    const title = separate ? ' теперь можно купить отдельно' : ' уже в магазине';
    return {active,messages:['🔔 ' + name + title + '\n\n' + details]};
  }
  const messages = [];
  let body = '';
  for (const {name,separate,details} of lines) {
    const line = name + (separate ? ' теперь можно купить отдельно' : '') + '\n' + details;
    if (body && body.length + line.length > 3600) { messages.push(body); body = ''; }
    body += '\n\n' + line;
  }
  if (body) messages.push(body);
  return {active, messages:messages.map(m => '🔔 В магазине ' + count(lines.length) + ' из избранного' + m)};
}
