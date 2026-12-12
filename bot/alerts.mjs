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
const help = 'Открой «Избранное» на сайте, нажми «В Telegram» и отправь мне готовое сообщение. После изменения избранного отправь список заново.\n\nПроверяю магазин примерно каждые 15 минут. Ответы тоже приходят при проверке.\n/status — сколько предметов отслеживается\n/stop — отключить уведомления\n\n' + home;

export function command(user, text) {
  const [cmd,...args] = text.trim().toLowerCase().split(/\s+/);
  if (cmd === '/start' || cmd === '/help') return help;
  if (cmd === '/stop') {
    user.paused = true;
    return 'Уведомления отключены. Чтобы снова их получать, отправь список с сайта.';
  }
  if (cmd === '/status') return user.paused ? 'Уведомления отключены.' :
    'Предметов в списке: ' + user.keys.length + '.';
  if (!['/sync','/add'].includes(cmd)) return help;
  if (!args.length || args.some(k => !/^(item|offer):[a-z0-9._:/-]{1,250}$/.test(k))) {
    return 'Не смог прочитать список. Отправь готовое сообщение с сайта без изменений.';
  }
  const keys = [...new Set(cmd === '/sync' ? args : user.keys.concat(args))];
  if (keys.length > 500) return 'Лимит бота — 500 предметов. Предыдущий список сохранён.';
  user.keys = keys;
  user.paused = false;
  user.active = Object.fromEntries(keys.filter(k => user.active[k]).map(k => [k,user.active[k]]));
  return 'Отслеживаю предметы из избранного (' + keys.length + '). Если они появятся в продаже, напишу сюда.';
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
    const price = offer.price.toLocaleString('ru-RU') + ' В-баксов';
    const until = Number.isFinite(offer.end) ? '\nДо ' + formatTime.format(offer.end) + ' МСК' : '';
    lines.push(offer.name + '\n' + (offer.included ? 'В составе «' + offer.pack + '» за ' : '') + price + until);
  }
  const messages = [];
  let body = '';
  for (const line of lines) {
    if (body && body.length + line.length > 3600) { messages.push(body); body = ''; }
    body += '\n\n' + line;
  }
  if (body) messages.push(body);
  return {active, messages:messages.map(m => '❤️ Избранное в магазине' + m + '\n\n' + home)};
}
