const arr = (value) => Array.isArray(value) ? value : [];
export const text = (value) => String(value ?? '').trim();
export const number = (value) => Number.isFinite(Number(value)) ? Number(value) : 0;
export const clone = (value) => JSON.parse(JSON.stringify(value ?? {}));
export const APP_TIME_ZONE = 'America/Manaus';

export function money(value, cents = false) {
  const amount = cents ? number(value) / 100 : number(value);
  return new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(amount);
}

export function dateKeyInTimeZone(value = new Date()) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}`;
}

export function dateTimeLocalValue(value) {
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return '';
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: APP_TIME_ZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const map = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${map.year}-${map.month}-${map.day}T${map.hour}:${map.minute}`;
}

export function dateLabel(value, withTime = false) {
  if (!value) return '—';
  const raw = text(value);
  const direct = raw.match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (direct) return `${direct[3]}/${direct[2]}/${direct[1]}`;
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return raw || '—';
  return new Intl.DateTimeFormat('pt-BR', withTime
    ? { dateStyle: 'short', timeStyle: 'short', timeZone: APP_TIME_ZONE }
    : { dateStyle: 'short', timeZone: APP_TIME_ZONE }
  ).format(date);
}

export function invoiceCents(invoice = {}) {
  for (const key of ['amount_cents', 'total_cents', 'value_cents', 'price_cents']) {
    const value = Number(invoice?.[key]);
    if (Number.isFinite(value)) return Math.max(0, Math.round(value));
  }
  for (const key of ['amount', 'total', 'value', 'price']) {
    const value = Number(invoice?.[key]);
    if (Number.isFinite(value)) return Math.max(0, Math.round(value * 100));
  }
  return 0;
}

export function normalized(value) {
  return text(value).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

export function paidInvoice(invoice = {}) {
  return /pago|paga|paid|baixado|recebido|quitado/.test(normalized(invoice.status));
}

export function invoiceCashbackUsedCents(invoice = {}) {
  if (!paidInvoice(invoice)) return 0;
  const amount = Math.max(0, Math.round(Number(invoice?.cashback_discount_applied_cents) || 0));
  if (!amount) return 0;
  const discountStatus = normalized(invoice?.cashback_discount_status);
  if (/released|refund|estorn|cancel/.test(discountStatus)) return 0;
  return Math.min(invoiceCents(invoice), amount);
}

export function invoiceReceivedCents(invoice = {}) {
  if (!paidInvoice(invoice)) return 0;
  const gross = invoiceCents(invoice), cashback = invoiceCashbackUsedCents(invoice);
  if (cashback > 0) {
    const explicit = Number(invoice?.cashback_pix_amount_cents);
    if (Number.isFinite(explicit)) return Math.max(0, Math.min(gross, Math.round(explicit)));
  }
  return Math.max(0, gross - cashback);
}

export function paymentGroup(invoice = {}) {
  const source = normalized(`${invoice?.payment_method || ''} ${invoice?.bank_status_detail || ''} ${invoice?.bank_provider || ''}`);
  if (/cartao|card|credito|credit/.test(source)) return 'card';
  if (/pix/.test(source)) return 'pix';
  if (/boleto|ticket|carnet|carne|billet/.test(source)) return 'boleto';
  if (/cashback/.test(source)) return 'cashback';
  if (text(invoice?.bank_pix_code) || text(invoice?.pix_copy_paste)) return 'pix';
  if (text(invoice?.bank_barcode) || text(invoice?.bank_digitable_line) || text(invoice?.bank_ticket_url) || text(invoice?.bank_pdf_url)) return 'boleto';
  return 'other';
}

export function clientCashbackBalanceCents(client = {}) {
  const direct = Number(client?.cashback_balance_cents);
  if (Number.isFinite(direct)) return Math.max(0, Math.round(direct));
  const legacy = Number(client?.cashback_balance);
  return Number.isFinite(legacy) ? Math.max(0, Math.round(legacy * 100)) : 0;
}

export function canceledInvoice(invoice = {}) {
  return /cancel|renegoci|substitu|rejeit|expirad/.test(normalized(invoice.status));
}

export function openInvoice(invoice = {}) {
  return !paidInvoice(invoice) && !canceledInvoice(invoice);
}

export function overdueInvoice(invoice = {}, today = dateKeyInTimeZone()) {
  return openInvoice(invoice) && Boolean(text(invoice.due_date).slice(0, 10)) && text(invoice.due_date).slice(0, 10) < today;
}

export function lateFeeRules(settings = {}) {
  const enabled = settings?.late_fee_enabled === true || String(settings?.late_fee_enabled).toLowerCase() === 'true';
  const finePercent = Math.max(0, Math.min(20, Number(settings?.late_fine_percent ?? 2) || 0));
  const dailyInterestPercent = Math.max(0, Math.min(1, Number(settings?.late_interest_daily_percent ?? 0.033) || 0));
  const startAfterDays = Math.max(1, Math.min(30, Math.floor(Number(settings?.late_charge_after_days) || 1)));
  return { enabled, finePercent, dailyInterestPercent, startAfterDays };
}

export function invoiceLateBreakdown(invoice = {}, settings = {}, today = dateKeyInTimeZone()) {
  const baseCents = invoiceCents(invoice), rules = lateFeeRules(settings), dueKey = text(invoice?.due_date || invoice?.dueDate).slice(0, 10);
  if (!rules.enabled || !openInvoice(invoice) || !baseCents || !/^\d{4}-\d{2}-\d{2}$/.test(dueKey) || dueKey >= today) {
    return { ...rules, baseCents, overdueDays: 0, chargeDays: 0, fineCents: 0, interestCents: 0, feesCents: 0, totalCents: baseCents };
  }
  const due = new Date(`${dueKey}T12:00:00Z`), now = new Date(`${today}T12:00:00Z`);
  const overdueDays = Math.max(0, Math.floor((now - due) / 86400000)), chargeDays = overdueDays >= rules.startAfterDays ? overdueDays - rules.startAfterDays + 1 : 0;
  if (!chargeDays) return { ...rules, baseCents, overdueDays, chargeDays, fineCents: 0, interestCents: 0, feesCents: 0, totalCents: baseCents };
  const fineCents = Math.round(baseCents * rules.finePercent / 100), interestCents = Math.round(baseCents * rules.dailyInterestPercent / 100 * chargeDays), feesCents = fineCents + interestCents;
  return { ...rules, baseCents, overdueDays, chargeDays, fineCents, interestCents, feesCents, totalCents: baseCents + feesCents };
}

export function statusKind(value) {
  const normalizedValue = normalized(value);
  if (/pago|paid|online|ativo|conectado|success|conclu|resolvido|liberado|sincronizado/.test(normalizedValue)) return 'success';
  if (/vencid|atras|offline|bloque|erro|falh|cancel|rejeit|inativ|suspens|urgente/.test(normalizedValue)) return 'danger';
  if (/pend|aguard|process|andamento|atendimento|agendad|atencao|alta/.test(normalizedValue)) return 'warning';
  return 'neutral';
}

export function mergedClients(state = {}, remote = []) {
  const local = arr(state.clients), map = new Map(local.map((item) => [Number(item?.id), item]));
  for (const item of arr(remote)) map.set(Number(item?.id), { ...(map.get(Number(item?.id)) || {}), ...item });
  return [...map.values()].filter((item) => Number(item?.id) > 0).sort((a, b) => text(a.name).localeCompare(text(b.name), 'pt-BR'));
}

export function mergedRouters(state = {}, remote = []) {
  const local = arr(state.routers), map = new Map(local.map((item) => [Number(item?.id), item]));
  for (const item of arr(remote)) map.set(Number(item?.id), { ...(map.get(Number(item?.id)) || {}), ...item });
  return [...map.values()].filter((item) => Number(item?.id) > 0).sort((a, b) => text(a.name).localeCompare(text(b.name), 'pt-BR'));
}

export function collections(state = {}) {
  return {
    plans: arr(state.plans),
    invoices: arr(state.invoices),
    cashback: arr(state.cashback_transactions),
    negotiations: arr(state.negotiations),
    tickets: arr(state.tickets),
    audit: arr(state.audit || state.audit_log || state.history || state.logs),
  };
}

export function clientName(clients, id, snapshot = '') {
  return text(arr(clients).find((item) => Number(item?.id) === Number(id))?.name) || text(snapshot) || `Cliente #${id || '—'}`;
}

export function nextId(items = [], fallback = 0) {
  return Math.max(Number(fallback) || 0, ...arr(items).map((item) => Number(item?.id) || 0)) + 1;
}

export function nextContract(clients = []) {
  const year = Number(dateKeyInTimeZone().slice(0, 4)) || new Date().getUTCFullYear();
  let seq = Math.max(0, ...arr(clients).map((item) => {
    const match = text(item?.contract_number).match(/(\d+)$/);
    return match ? Number(match[1]) || 0 : Number(item?.id) || 0;
  })) + 1;
  let code = '';
  do { code = `CTR-${year}-${String(seq++).padStart(6, '0')}`; }
  while (arr(clients).some((item) => text(item?.contract_number) === code));
  return code;
}

export function ticketNumber(ticket = {}) {
  const explicit = text(ticket.ticket_number || ticket.number);
  return explicit || `CH-${String(Number(ticket.id) || 0).padStart(6, '0')}`;
}

export const TICKET_SERVICE_TYPES = Object.freeze(['Manutenção','Instalação','Retirada de equipamento','Reparo','Mudança de endereço','Cancelamento','Outros']);
export function ticketServiceType(ticket = {}) {
  const explicit=normalized(ticket.service_type),category=normalized(ticket.category);
  return TICKET_SERVICE_TYPES.find(type=>normalized(type)===explicit) || TICKET_SERVICE_TYPES.find(type=>normalized(type)===category&&type!=='Outros') || '';
}

export function ticketClosed(ticket = {}) {
  return /resolvido|concluido|concluído|cancelado|fechado/.test(normalized(ticket.status));
}

export function ticketSlaDue(priority = 'Normal', base = new Date()) {
  const hours = { baixa: 24, normal: 12, alta: 4, urgente: 2 }[normalized(priority)] || 12;
  const date = new Date(base);
  date.setHours(date.getHours() + hours);
  return date.toISOString();
}

export function ticketOverdue(ticket = {}) {
  if (ticketClosed(ticket) || !ticket.sla_due_at) return false;
  const due = new Date(ticket.sla_due_at);
  return !Number.isNaN(due.getTime()) && due.getTime() < Date.now();
}

export function formatBytes(value) {
  let amount = Math.max(0, Number(value) || 0), unit = 0;
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit += 1; }
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: unit < 2 ? 0 : 1 }).format(amount)} ${units[unit]}`;
}

export function formatRate(value) {
  let amount = Math.max(0, Number(value) || 0), unit = 0;
  const units = ['bps', 'Kbps', 'Mbps', 'Gbps'];
  while (amount >= 1000 && unit < units.length - 1) { amount /= 1000; unit += 1; }
  return `${new Intl.NumberFormat('pt-BR', { maximumFractionDigits: unit < 2 ? 0 : 1 }).format(amount)} ${units[unit]}`;
}

export function dashboardStats({ state = {}, clients = [], protocols = [], tickets = null } = {}) {
  const invoices = arr(state.invoices), today = dateKeyInTimeZone(), support = tickets === null ? arr(protocols) : arr(tickets);
  const active = clients.filter((item) => !/cancel|inativ/.test(normalized(item.status))).length;
  const blocked = clients.filter((item) => /bloque|suspens/.test(normalized(item.status))).length;
  const overdue = invoices.filter((item) => overdueInvoice(item, today)).length;
  const paidRevenue = invoices.filter(paidInvoice).reduce((sum, item) => sum + invoiceReceivedCents(item), 0);
  const openProtocols = support.filter((item) => !ticketClosed(item)).length;
  return { active, blocked, overdue, paidRevenue, openProtocols, invoices };
}

// Resumo da Central: somente dados já carregados, sem consultas adicionais.
export function dashboardFinancial(invoices = [], period = 'month', range = {}, now = new Date(), settings = {}) {
  const today = new Intl.DateTimeFormat('sv-SE', {timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const [year,month] = today.split('-').map(Number);
  const monthDate = (offset, end = false) => new Date(Date.UTC(year, month - 1 + offset + (end ? 1 : 0), end ? 0 : 1)).toISOString().slice(0,10);
  const validDay = (value) => /^\d{4}-\d{2}-\d{2}$/.test(text(value));
  const dateKey = (value) => {const raw=text(value),direct=raw.match(/^(\d{4}-\d{2}-\d{2})/);return direct?direct[1]:'';};
  const dueDay = row => dateKey(row.due_date || row.dueDate);
  const paymentDay = row => dateKey(row.paid_at || row.bank_paid_at || row.paidAt);
  const start = period==='today'?today:period==='previous'?monthDate(-1):period==='custom'&&validDay(range.start)?range.start:monthDate(0);
  const end = period==='today'?today:period==='previous'?monthDate(-1,true):period==='custom'&&validDay(range.end)?range.end:monthDate(0,true);
  const rows = arr(invoices).filter(row => !canceledInvoice(row));
  const paid = rows.filter(paidInvoice), open = rows.filter(openInvoice);
  const sum = (items,fn) => items.reduce((total,row)=>total+fn(row),0);
  const inRange = (day,from,to) => Boolean(day && day>=from && day<=to);
  const metrics = (from,to) => {
    const due=rows.filter(row=>inRange(dueDay(row),from,to));
    const pending=open.filter(row=>inRange(dueDay(row),from,to));
    const late=pending.filter(row=>overdueInvoice(row,today));
    return {received:sum(paid.filter(row=>inRange(paymentDay(row),from,to)),invoiceReceivedCents),
      expected:sum(due,invoiceCents),receivable:sum(pending,invoiceCents),
      overdue:sum(late,row=>invoiceLateBreakdown(row,settings,today).totalCents),
      overdueBase:sum(late,invoiceCents),overdueCount:late.length};
  };
  const history=Array.from({length:6},(_,index)=>{const offset=index-5,from=monthDate(offset);return {month:from.slice(0,7),...metrics(from,monthDate(offset,true))};});
  const nextDay=new Date(Date.parse(today+'T12:00:00Z')+7*86400000).toISOString().slice(0,10);
  const upcoming=open.filter(row=>inRange(dueDay(row),today,nextDay));
  // O cartão de atraso deve acompanhar o contador de faturas vencidas,
  // independentemente do período selecionado para os demais indicadores.
  const overdueToday=dateKeyInTimeZone(now);
  const allOverdue=open.filter(row=>overdueInvoice(row,overdueToday));
  const overdueTotal=sum(allOverdue,row=>invoiceLateBreakdown(row,settings,overdueToday).totalCents);
  return {today,start,end,...metrics(start,end),overdueTotal,history,upcomingCount:upcoming.length,upcomingValue:sum(upcoming,invoiceCents),paidWithoutDate:paid.filter(row=>!paymentDay(row)).length};
}

// Financeiro: recortes de leitura compartilhados pelo painel e pelos relatórios.
export function financeReport(invoices = [], period = 'month', range = {}, now = new Date()) {
  const today = new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(now);
  const [year,month] = today.split('-').map(Number);
  const monthStart = offset => new Date(Date.UTC(year,month-1+offset,1)).toISOString().slice(0,10);
  const monthEnd = offset => new Date(Date.UTC(year,month+offset,0)).toISOString().slice(0,10);
  const validDate = value => /^\d{4}-\d{2}-\d{2}$/.test(text(value)) && Number.isFinite(Date.parse(value+'T12:00:00Z')) && new Date(value+'T12:00:00Z').toISOString().slice(0,10)===value;
  // Conserva a referência legada usada no Financeiro anterior em faturas antigas.
  const key = value => {const raw=text(value),direct=raw.match(/^(\d{4})-(\d{2})(?:-(\d{2}))?/);if(direct)return direct[0];const d=new Date(raw);return Number.isNaN(d.getTime())?'':new Intl.DateTimeFormat('sv-SE',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(d);};
  const paidKey = row => key(row.paid_at||row.bank_paid_at||row.paidAt||row.bank_last_sync_at||row.due_date);
  const dueKey = row => key(row.due_date||row.dueDate||row.reference||row.competency);
  const inRange = (day,from,to) => Boolean(day&&(day.length===7 ? from.slice(0,7)<=day&&day<=to.slice(0,7)&&from.endsWith('-01')&&to===monthEndFor(to.slice(0,7)) : day>=from&&day<=to));
  function monthEndFor(key){const [y,m]=key.split('-').map(Number);return new Date(Date.UTC(y,m,0)).toISOString().slice(0,10);}
  let start=period==='today'?today:period==='previous'?monthStart(-1):period==='custom'&&validDate(range.start)?range.start:monthStart(0);
  let end=period==='today'?today:period==='previous'?monthEnd(-1):period==='custom'&&validDate(range.end)?range.end:monthEnd(0);
  if(start>end)[start,end]=[end,start];
  const rows=arr(invoices),allPaid=rows.filter(paidInvoice),allOpen=rows.filter(openInvoice);
  const sum=(list,fn=invoiceCents)=>list.reduce((total,row)=>total+fn(row),0);
  const slice=(from,to)=>{
    const paid=allPaid.filter(x=>inRange(paidKey(x),from,to)),open=allOpen.filter(x=>inRange(dueKey(x),from,to));
    const due=rows.filter(x=>!canceledInvoice(x)&&inRange(dueKey(x),from,to)),settled=due.filter(paidInvoice);
    const overdue=open.filter(x=>overdueInvoice(x,today)),expected=sum(due),settledBase=sum(settled);
    return {paid,open,overdue,expected,settledBase,received:sum(paid,invoiceReceivedCents),receivable:sum(open),overdueBase:sum(overdue),collectionRate:expected?100*settledBase/expected:null,delinquencyRate:expected?100*sum(overdue)/expected:null};
  };
  const plusDays=(date,n)=>new Date(Date.parse(date+'T12:00:00Z')+n*86400000).toISOString().slice(0,10);
  const next=plusDays(today,7),dueToday=allOpen.filter(x=>dueKey(x)===today),upcoming=allOpen.filter(x=>dueKey(x)>today&&dueKey(x)<=next);
  return {today,start,end,paidKey,dueKey,plusDays,...slice(start,end),current:slice(monthStart(0),monthEnd(0)),previous:slice(monthStart(-1),monthEnd(-1)),dueToday,upcoming,allPaid,allOpen,allOverdue:allOpen.filter(x=>overdueInvoice(x,today)),sum,monthEndFor};
}

// Estimativa informativa: segue prazo individual da automação, nunca bloqueia acessos.
export function financeBlockForecast(clients = [], invoices = [], today, now = new Date()) {
  const next = Date.parse(today+'T12:00:00Z')+7*86400000;
  const openByClient=new Map();
  for(const row of arr(invoices)){
    const due=text(row.due_date||row.dueDate).slice(0,10),id=Number(row.client_id);
    if(!id||!['pendente','pending','vencida','vencido','overdue','open','aberta','aberto'].some(x=>normalized(row.status).includes(x))||!openInvoice(row)||!/^\d{4}-\d{2}-\d{2}$/.test(due)||!Number.isFinite(Date.parse(due+'T12:00:00Z')))continue;
    const prev=openByClient.get(id);if(!prev||due<prev.due)openByClient.set(id,{due,row});
  }
  return arr(clients).flatMap(c=>{
    const auto=c.auto_block===true||['true','1','sim','yes','on'].includes(normalized(c.auto_block));
    const blocked= /bloque|suspens|cancel|inativ/.test(normalized(c.status))||/bloqueado/.test(normalized(c.mikrotik_status));
    const manual=Date.parse(text(c.manual_blocked_at)),released=Date.parse(text(c.manual_unblocked_at)),trust=Date.parse(text(c.trust_release_until));
    if(!auto||blocked||(Number.isFinite(manual)&&(!Number.isFinite(released)||manual>released))||trust>now.getTime()||normalized(c.connection_type||'PPPoE')!=='pppoe'||!Number(c.router_id)||!text(c.pppoe_username||c.pppoe_user))return [];
    const debt=openByClient.get(Number(c.id));if(!debt)return [];
    const limit=Math.ceil(Math.max(1,Math.min(365,Number(c.block_after_days)||7))),at=Date.parse(debt.due+'T12:00:00Z')+limit*86400000;
    if(at>next)return [];
    return [{client:c,invoice:debt.row,date:new Date(at).toISOString().slice(0,10),limit,eligible:at<=Date.parse(today+'T12:00:00Z')}];
  }).sort((a,b)=>a.date.localeCompare(b.date)||text(a.client.name).localeCompare(text(b.client.name),'pt-BR'));
}
