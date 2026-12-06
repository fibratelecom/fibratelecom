import { dataApi, mikrotikApi } from './api.js';
import { invoiceCents, money, nextContract, text, TICKET_SERVICE_TYPES } from './model.js?v=20261206-os-servicos-tecnico';
import { ctoPortSummary, findViability, geocodeAddress, networkCtos } from './network-map.js';
import { attr, checkbox, field, formMoney, moneyToCents, option, PERMISSIONS, selectField, textareaField ,table} from './ui-kit.js';

let clientCepTimer=0;
let clientProfileRequest=0;
let clientIpRequest=0;
let clientIpTimer=0;
let clientNetworkContext={state:{},clients:[],contracts:[],routers:[]};

function clientFormTarget(target){
  const form=target?.closest?.('#client-form');
  return form instanceof HTMLFormElement?form:null;
}

function clientFormCepStatus(form,message=''){
  const status=form?.querySelector?.('[data-client-cep-status]');
  if(status)status.textContent=message;
}

function clientFormProfileStatus(form,message=''){
  const status=form?.querySelector?.('[data-client-profile-status]');
  if(status)status.textContent=message;
}

function clientFormIpStatus(form,message=''){
  const status=form?.querySelector?.('[data-client-ip-status]');
  if(status)status.textContent=message;
}

function clientFormViabilityStatus(form,message=''){
  const status=form?.querySelector?.('[data-client-viability-status]');
  if(status)status.textContent=message;
}

function currentClientServiceKey(form){
  const id=Number(form?.elements?.id?.value)||0;
  return id?`client:${id}`:'';
}

function ctoById(id){
  return networkCtos(clientNetworkContext.state).find((item)=>String(item?.id)===String(id))||null;
}

function syncClientRouterFromCto(form,cto){
  const routerId=Number(cto?.router_id)||0,select=form?.elements?.router_id;
  if(!routerId||!select||String(select.value)===String(routerId))return;
  if(![...select.options].some((item)=>String(item.value)===String(routerId)))return;
  select.value=String(routerId);
  select.dispatchEvent(new Event('change',{bubbles:true}));
}

function refreshClientCtoPorts(form,preferredPort=''){
  const ctoSelect=form?.elements?.cto_id,portSelect=form?.elements?.cto_port;
  if(!ctoSelect||!portSelect)return;
  const ctoId=text(ctoSelect.value),currentKey=currentClientServiceKey(form),currentPort=Math.trunc(Number(preferredPort||portSelect.value)||0);
  portSelect.setCustomValidity('');
  if(!ctoId){
    portSelect.replaceChildren(new Option('Selecione a CTO primeiro',''));
    portSelect.value='';portSelect.disabled=true;portSelect.required=false;
    clientFormViabilityStatus(form,'CTO e porta são opcionais para cadastros antigos. Use “Analisar viabilidade” para localizar e sugerir automaticamente.');
    return;
  }
  const cto=ctoById(ctoId);
  if(!cto){
    portSelect.replaceChildren(new Option('CTO não encontrada',''));portSelect.disabled=true;portSelect.required=true;portSelect.setCustomValidity('CTO selecionada não foi encontrada.');return;
  }
  const summary=ctoPortSummary(cto,clientNetworkContext.clients,clientNetworkContext.contracts,currentKey),ports=[...summary.free];
  const options=[new Option(ports.length?'Selecione uma porta':'Sem porta disponível',''),...ports.map((port)=>new Option(`Porta ${port}`,String(port),false,port===currentPort))];
  portSelect.replaceChildren(...options);portSelect.disabled=false;portSelect.required=true;
  if(currentPort&&ports.includes(currentPort))portSelect.value=String(currentPort);else if(currentPort)portSelect.value='';
  if(!ports.length)portSelect.setCustomValidity(`${cto.name||'A CTO'} está sem porta disponível.`);
  clientFormViabilityStatus(form,`${cto.name||'CTO'} · ${summary.available} porta${summary.available===1?'':'s'} livre${summary.available===1?'':'s'} de ${summary.total}. ${summary.reserved.length?`${summary.reserved.length} reservada(s). `:''}${summary.defect.length?`${summary.defect.length} com defeito.`:''}`);
  syncClientRouterFromCto(form,cto);
}

function clientAddressFromForm(form){
  return {address:form?.elements?.address?.value,number:form?.elements?.address_number?.value,neighborhood:form?.elements?.neighborhood?.value,city:form?.elements?.city?.value,state:form?.elements?.state?.value,zip_code:form?.elements?.zip_code?.value};
}

async function analyzeClientViability(form){
  const button=form?.querySelector?.('[data-client-viability]');
  if(!form||!button)return;
  button.disabled=true;button.textContent='Analisando…';clientFormViabilityStatus(form,'Localizando endereço e verificando as CTOs próximas…');
  try{
    const ctos=networkCtos(clientNetworkContext.state);
    if(!ctos.length)throw new Error('Cadastre pelo menos uma CTO no Mapa antes de analisar a viabilidade.');
    const found=await geocodeAddress(clientAddressFromForm(form));
    if(form.elements.latitude)form.elements.latitude.value=String(found.lat);
    if(form.elements.longitude)form.elements.longitude.value=String(found.lng);
    const analysis=findViability({lat:found.lat,lng:found.lng,state:clientNetworkContext.state,clients:clientNetworkContext.clients,contracts:clientNetworkContext.contracts,currentServiceKey:currentClientServiceKey(form)}),recommended=analysis.recommendation,nearest=analysis.nearest;
    if(!recommended){
      if(form.elements.cto_distance_m)form.elements.cto_distance_m.value='';
      const fallback=analysis.nearestFree;
      clientFormViabilityStatus(form,fallback?`Sem CTO com porta livre dentro de ${analysis.maxDistanceM} m. A primeira com disponibilidade é ${fallback.cto.name||'CTO'}, a ${fallback.distance} m.`:`Nenhuma CTO com porta disponível foi encontrada. Confira a planta da rede.`);
      return;
    }
    form.elements.cto_id.value=String(recommended.cto.id);
    if(form.elements.cto_distance_m)form.elements.cto_distance_m.value=String(recommended.distance);
    refreshClientCtoPorts(form,recommended.ports.free[0]||'');
    if(recommended.ports.free[0])form.elements.cto_port.value=String(recommended.ports.free[0]);
    syncClientRouterFromCto(form,recommended.cto);
    const fallbackText=nearest&&String(nearest.cto.id)!==String(recommended.cto.id)&&nearest.ports.available===0?`A ${nearest.cto.name||'CTO mais próxima'} está lotada; foi escolhida a próxima com disponibilidade. `:'';
    const fiberText=recommended.networkDistance===null?'Traçado da fibra ainda não mapeado.':`Rede mapeada a aproximadamente ${recommended.networkDistance} m do endereço.`;
    clientFormViabilityStatus(form,`${fallbackText}${recommended.cto.name||'CTO'} · ${recommended.distance} m · porta ${recommended.ports.free[0]} sugerida · ${recommended.ports.available} livre(s). ${fiberText}`);
  }catch(error){
    clientFormViabilityStatus(form,error instanceof Error?error.message:String(error));
  }finally{button.disabled=false;button.textContent='Analisar viabilidade';}
}

function clearClientMapLocation(form){
  if(form?.elements?.latitude)form.elements.latitude.value='';
  if(form?.elements?.longitude)form.elements.longitude.value='';
  if(form?.elements?.cto_distance_m)form.elements.cto_distance_m.value='';
  if(text(form?.elements?.cto_id?.value))clientFormViabilityStatus(form,'Endereço alterado. Analise a viabilidade novamente para confirmar distância e localização.');
}

function ipv4Parts(value){
  const parts=text(value).split('.'),nums=parts.map(Number);
  if(parts.length!==4||nums.some((n)=>!Number.isInteger(n)||n<0||n>255))return null;
  return nums;
}

async function clientRouterAccess(routerId){
  const id=Number(routerId)||0;
  if(!id)throw new Error('Selecione o MikroTik.');
  const routers=await dataApi.routers(),router=(Array.isArray(routers)?routers:[]).find((item)=>Number(item?.id)===id);
  if(!router)throw new Error('MikroTik selecionado não foi encontrado.');
  const secret=await dataApi.routerSecret(id);
  if(!secret?.password)throw new Error(`Senha segura do MikroTik ${router.name||id} não cadastrada.`);
  return {...router,password:secret.password};
}

async function fillClientAddressByCep(form,cep){
  if(!form?.isConnected||form.dataset.cepLoading===cep)return;
  form.dataset.cepLoading=cep;
  clientFormCepStatus(form,'Consultando CEP…');
  try{
    const response=await fetch(`https://viacep.com.br/ws/${cep}/json/`,{headers:{Accept:'application/json'}});
    if(!response.ok)throw new Error(`HTTP ${response.status}`);
    const result=await response.json(),current=text(form.elements?.zip_code?.value).replace(/\D/g,'');
    if(!form.isConnected||current!==cep)return;
    if(result?.erro){clientFormCepStatus(form,'CEP não encontrado. Preencha o endereço manualmente.');return;}
    form.elements.zip_code.value=`${cep.slice(0,5)}-${cep.slice(5)}`;
    if(form.elements.address)form.elements.address.value=text(result?.logradouro);
    if(form.elements.neighborhood)form.elements.neighborhood.value=text(result?.bairro);
    if(form.elements.city)form.elements.city.value=text(result?.localidade);
    if(form.elements.state)form.elements.state.value=text(result?.uf).toUpperCase();
    form.dataset.cepLoaded=cep;
    clientFormCepStatus(form,'Endereço preenchido automaticamente pelo CEP.');
  }catch{
    if(form?.isConnected)clientFormCepStatus(form,'Não foi possível consultar o CEP agora. Preencha o endereço manualmente.');
  }finally{
    if(form?.dataset?.cepLoading===cep)delete form.dataset.cepLoading;
  }
}

async function loadClientMikrotikProfiles(form,routerId,preferred=''){
  const select=form?.elements?.mikrotik_profile,id=Number(routerId)||0;
  if(!select)return;
  if(!id){
    select.replaceChildren(new Option('Selecione o MikroTik primeiro',''));
    clientFormProfileStatus(form,'Selecione o MikroTik para carregar os profiles reais do RouterOS.');
    return;
  }
  const requestId=++clientProfileRequest,previous=text(select.value),desired=text(preferred)||previous;
  select.setAttribute('aria-busy','true');
  clientFormProfileStatus(form,'Carregando profiles diretamente do MikroTik…');
  try{
    const router=await clientRouterAccess(id);
    const result=await mikrotikApi.run('router.profiles',router),names=[...new Set((Array.isArray(result?.profiles)?result.profiles:[]).map((item)=>text(item?.name)).filter(Boolean))];
    if(requestId!==clientProfileRequest||!form.isConnected||Number(form.elements?.router_id?.value)!==id)return;
    if(!names.length)throw new Error('Nenhum profile PPP foi retornado pelo MikroTik.');
    const selected=names.includes(desired)?desired:names.includes(previous)?previous:names.includes('default')?'default':names[0];
    select.replaceChildren(...names.map((name)=>new Option(name,name,false,name===selected)));
    select.value=selected;
    clientFormProfileStatus(form,`${names.length} profile${names.length===1?'':'s'} carregado${names.length===1?'':'s'} diretamente do MikroTik.`);
  }catch(error){
    if(requestId===clientProfileRequest&&form?.isConnected)clientFormProfileStatus(form,error instanceof Error?error.message:String(error));
  }finally{
    if(requestId===clientProfileRequest&&select?.isConnected)select.removeAttribute('aria-busy');
  }
}

async function loadClientMikrotikIpState(form,routerId){
  const input=form?.elements?.ip,id=Number(routerId)||0;
  if(!input)return;
  clearTimeout(clientIpTimer);
  if(!id){
    const mustValidate=text(input.value)&&text(form.elements?.connection_type?.value).toLowerCase()==='pppoe';
    input.setCustomValidity(mustValidate?'Selecione o MikroTik para validar este IP antes de salvar.':'');
    clientFormIpStatus(form,mustValidate?'Selecione o MikroTik para validar o IP fixo/remoto antes de salvar.':'IP fixo/remoto opcional. Se preenchido, selecione o MikroTik para validá-lo.');
    return;
  }
  if(text(form.elements?.connection_type?.value).toLowerCase()!=='pppoe'){
    input.setCustomValidity('');
    clientFormIpStatus(form,'IP fixo/remoto é opcional. A validação de remote-address é aplicada aos acessos PPPoE.');
    return;
  }
  if(!text(input.value)){
    input.setCustomValidity('');
    clientFormIpStatus(form,'IP fixo/remoto opcional. Deixe vazio para clientes que recebem IP quando conectam.');
    return;
  }
  const requestId=++clientIpRequest;
  input.setAttribute('aria-busy','true');
  input.setCustomValidity('Validando o IP no MikroTik…');
  clientFormIpStatus(form,'Consultando os remote-address já usados no MikroTik…');
  try{
    const router=await clientRouterAccess(id),[snapshot,localClients]=await Promise.all([mikrotikApi.run('router.sync',router),dataApi.clients()]);
    if(requestId!==clientIpRequest||!form.isConnected||Number(form.elements?.router_id?.value)!==id)return;
    const secrets=Array.isArray(snapshot?.pppSecrets)?snapshot.pppSecrets:[],clientRows=(Array.isArray(localClients)?localClients:[]).filter((client)=>Number(client?.router_id)===id),currentId=Number(form.elements?.id?.value)||0,originalUsername=text(form.dataset.originalPppoeUsername);
    const ip=text(input.value),parts=ipv4Parts(ip);
    if(!ip){
      input.setCustomValidity('');
      clientFormIpStatus(form,'IP fixo/remoto opcional. Deixe vazio para clientes que recebem IP quando conectam.');
      return;
    }
    if(!parts||parts[3]===0||parts[3]===255){
      input.setCustomValidity('Informe um IPv4 válido para o cliente.');
      clientFormIpStatus(form,`O IP ${ip} não é um IPv4 de cliente válido.`);
      return;
    }
    const remoteConflict=secrets.find((item)=>text(item?.remoteAddress)===ip&&(!originalUsername||text(item?.name)!==originalUsername)),localConflict=clientRows.find((client)=>text(client?.ip)===ip&&(!currentId||Number(client?.id)!==currentId)&&secrets.some((secret)=>text(secret?.name)===text(client?.pppoe_username||client?.pppoe_user)&&text(secret?.remoteAddress)===ip));
    if(remoteConflict||localConflict){
      const owner=remoteConflict?`PPPoE ${text(remoteConflict?.name)||'existente'}`:`cliente ${text(localConflict?.name)||text(localConflict?.contract_number)||localConflict?.id}`;
      input.setCustomValidity(`IP ${ip} já está em uso no MikroTik por ${owner}. Escolha outro IP.`);
      clientFormIpStatus(form,`IP ${ip} DUPLICADO: já está em uso por ${owner}. O Provedor Plus não permitirá salvar este remote-address.`);
      return;
    }
    input.setCustomValidity('');
    clientFormIpStatus(form,`IP ${ip} disponível no MikroTik selecionado. ${secrets.length} acesso${secrets.length===1?'':'s'} PPPoE conferido${secrets.length===1?'':'s'}.`);
  }catch(error){
    if(requestId===clientIpRequest&&form?.isConnected){
      input.setCustomValidity('Não foi possível validar este IP no MikroTik. Tente novamente antes de salvar.');
      clientFormIpStatus(form,`Validação obrigatória do IP falhou. O cadastro não será salvo com IP fixo até o MikroTik responder: ${error instanceof Error?error.message:String(error)}`);
    }
  }finally{
    if(requestId===clientIpRequest&&input?.isConnected)input.removeAttribute('aria-busy');
  }
}

function selectClientProfile(form,value){
  const select=form?.elements?.mikrotik_profile,profile=text(value)||'default';
  if(!select)return;
  if([...select.options].some((item)=>item.value===profile))select.value=profile;
}

function handleClientFormField(event){
  const target=event.target,form=clientFormTarget(target);
  if(!form||!target?.name)return;
  if(['address','address_number','neighborhood','city','state','zip_code'].includes(target.name))clearClientMapLocation(form);
  if(target.name==='cto_id'){
    refreshClientCtoPorts(form,form.dataset.originalCtoId===String(target.value)?form.dataset.originalCtoPort:'');
    return;
  }
  if(target.name==='cto_port'){
    const cto=ctoById(form.elements?.cto_id?.value),port=Math.trunc(Number(target.value)||0),summary=cto?ctoPortSummary(cto,clientNetworkContext.clients,clientNetworkContext.contracts,currentClientServiceKey(form)):null;
    target.setCustomValidity(port&&summary&&!summary.free.includes(port)?'Esta porta não está disponível nesta CTO.':'');
    return;
  }
  if(target.name==='ip'){
    form.dataset.ipManual='1';
    clearTimeout(clientIpTimer);
    if(!text(target.value)){
      target.setCustomValidity('');
      clientFormIpStatus(form,'IP fixo/remoto opcional. Deixe vazio para clientes que recebem IP quando conectam.');
      return;
    }
    const routerId=Number(form.elements?.router_id?.value)||0,pppoe=text(form.elements?.connection_type?.value).toLowerCase()==='pppoe';
    if(pppoe&&routerId){
      target.setCustomValidity('Validando o IP no MikroTik…');
      clientFormIpStatus(form,'Validando o IP informado no MikroTik…');
      clientIpTimer=setTimeout(()=>loadClientMikrotikIpState(form,routerId),300);
    }else if(pppoe){
      target.setCustomValidity('Selecione o MikroTik para validar este IP antes de salvar.');
      clientFormIpStatus(form,'Selecione o MikroTik para validar o IP fixo/remoto antes de salvar.');
    }else target.setCustomValidity('');
    return;
  }
  if(target.name==='router_id'){
    const planProfile=text(form.elements?.plan_id?.selectedOptions?.[0]?.dataset?.profile)||'default';
    loadClientMikrotikProfiles(form,target.value,planProfile);
    loadClientMikrotikIpState(form,target.value);
    return;
  }
  if(target.name==='connection_type'){
    const routerId=Number(form.elements?.router_id?.value)||0;
    if(text(target.value).toLowerCase()==='pppoe')loadClientMikrotikIpState(form,routerId);
    else if(form.elements?.ip){form.elements.ip.setCustomValidity('');clientFormIpStatus(form,'IP fixo/remoto é opcional. A validação de remote-address é aplicada aos acessos PPPoE.');}
    return;
  }
  if(target.name==='plan_id'){
    const selected=target.selectedOptions?.[0],selectedProfile=text(selected?.dataset?.profile)||'default',originalPlan=text(form.dataset.originalPlanId),originalProfile=text(form.dataset.originalMikrotikProfile);
    const profile=String(target.value)===originalPlan&&originalProfile?originalProfile:selectedProfile;
    selectClientProfile(form,profile);
    return;
  }
  if(target.name==='custom_monthly'){
    if(form.elements?.custom_monthly_cents)form.elements.custom_monthly_cents.value=String(moneyToCents(target.value));
    return;
  }
  if(target.name==='billing_mode'){
    const selected=target.selectedOptions?.[0];
    if(selected?.hasAttribute('data-bank')&&form.elements.billing_bank_provider)form.elements.billing_bank_provider.value=text(selected.dataset.bank);
    return;
  }
  if(target.name==='billing_bank_provider'){
    const mode=form.elements.billing_mode;
    if(mode?.value==='boleto'){
      const bank=text(target.value),selected=[...mode.options].find((item)=>item.value==='boleto'&&text(item.dataset.bank)===bank);
      if(selected)mode.selectedIndex=selected.index;
    }
    return;
  }
  if(target.name==='zip_code'){
    const cep=text(target.value).replace(/\D/g,'').slice(0,8);
    clearTimeout(clientCepTimer);
    if(cep.length!==8){delete form.dataset.cepLoaded;clientFormCepStatus(form,'');return;}
    if(form.dataset.cepLoaded===cep)return;
    clientCepTimer=setTimeout(()=>fillClientAddressByCep(form,cep),250);
  }
}

function handleClientWhatsapp(event){
  const button=event.target?.closest?.('[data-client-whatsapp]');
  if(!button)return;
  const form=button.closest('#client-form'),input=form?.elements?.phone;
  if(!(form instanceof HTMLFormElement)||!(input instanceof HTMLInputElement))return;
  let digits=text(input.value).replace(/\D/g,'').replace(/^0+/,'');
  if(digits.length===10||digits.length===11)digits=`55${digits}`;
  if(digits.length<12||digits.length>15){
    input.setCustomValidity('Informe um número de WhatsApp válido com DDD.');
    input.reportValidity();
    input.setCustomValidity('');
    input.focus();
    return;
  }
  window.open(`https://wa.me/${digits}`,'_blank','noopener,noreferrer');
}

function handleClientViability(event){
  const button=event.target?.closest?.('[data-client-viability]');
  if(!button)return;
  const form=button.closest('#client-form');
  if(form instanceof HTMLFormElement)void analyzeClientViability(form);
}

function updateSupportNegotiationPreview(form){
  if(!(form instanceof HTMLFormElement))return;
  const selected=[...form.querySelectorAll('input[name="invoice_ids"]:checked')],originalCents=selected.reduce((sum,input)=>sum+Math.max(0,Math.round(Number(input.dataset.amountCents)||0)),0),discountType=text(form.elements?.discount_type?.value)==='fixed'?'fixed':'percent',percentInput=form.elements?.discount_percent,fixedInput=form.elements?.discount_amount,entryInput=form.elements?.entry,interestInput=form.elements?.interest_percent;
  if(percentInput)percentInput.disabled=discountType!=='percent';
  if(fixedInput)fixedInput.disabled=discountType!=='fixed';
  const discountPercent=Math.max(0,Math.min(100,Number(percentInput?.value)||0));let discountCents=discountType==='fixed'?moneyToCents(fixedInput?.value):Math.round(originalCents*discountPercent/100);
  discountCents=originalCents>0?Math.min(Math.max(0,originalCents-1),discountCents):0;
  const netCents=Math.max(0,originalCents-discountCents),installments=Math.max(1,Math.min(12,Math.floor(Number(form.elements?.installments?.value)||1))),periods=Math.max(0,installments-1),interestPercent=installments>1?Math.max(0,Math.min(20,Number(interestInput?.value)||0)):0;
  if(entryInput)entryInput.disabled=installments===1;
  if(interestInput)interestInput.disabled=installments===1;
  let entryCents=installments===1?netCents:moneyToCents(entryInput?.value),financedCents=installments>1?Math.max(0,netCents-entryCents):0,financedWithInterest=financedCents;
  const invalidEntry=installments>1&&(entryCents<1||entryCents>netCents-periods);
  if(entryInput)entryInput.setCustomValidity(invalidEntry?'Informe uma entrada válida, menor que o valor negociado e suficiente para as parcelas.':'');
  if(financedCents>0&&periods>0&&interestPercent>0){const rate=interestPercent/100,factor=Math.pow(1+rate,periods),payment=financedCents*(rate*factor)/(factor-1);financedWithInterest=Math.max(financedCents,Math.round(payment*periods));}
  const interestCents=Math.max(0,financedWithInterest-financedCents),totalCents=installments===1?netCents:entryCents+financedWithInterest,approxCents=periods?Math.ceil(financedWithInterest/periods):netCents;
  const set=(key,value)=>{const target=form.querySelector(`[data-negotiation-preview="${key}"]`);if(target)target.textContent=value};
  set('original',money(originalCents,true));set('discount',money(discountCents,true));set('interest',money(interestCents,true));set('entry',installments===1?'—':money(entryCents,true));set('installments',installments===1?'À vista':`${installments}x · entrada + ${periods} parcela${periods===1?'':'s'}`);set('total',money(totalCents,true));
  const note=form.querySelector('[data-negotiation-preview-note]');
  if(note)note.textContent=!selected.length?'Selecione pelo menos uma fatura vencida para calcular o acordo.':invalidEntry?'A entrada precisa ser menor que o valor negociado e deixar saldo suficiente para as parcelas.':installments===1?`Pagamento à vista previsto em ${money(netCents,true)}.`:`Entrada de ${money(entryCents,true)} + ${periods} parcela${periods===1?'':'s'} de aproximadamente ${money(approxCents,true)}. O valor final exato é ${money(totalCents,true)}.`;
}

function handleSupportNegotiationField(event){
  const form=event.target?.closest?.('#support-negotiation-form');
  if(form)updateSupportNegotiationPreview(form);
}

if(typeof document!=='undefined'){
  document.addEventListener('input',handleClientFormField);
  document.addEventListener('change',handleClientFormField);
  document.addEventListener('click',handleClientWhatsapp);
  document.addEventListener('click',handleClientViability);
  document.addEventListener('input',handleSupportNegotiationField);
  document.addEventListener('change',handleSupportNegotiationField);
}

export function createForms(ctx){
  const {state,clients,contracts,routers,data,byPlan,bankSafe,employees}=ctx;
  clientNetworkContext={state:state||{},clients:Array.isArray(clients)?clients:[],contracts:Array.isArray(contracts)?contracts:[],routers:Array.isArray(routers)?routers:[]};
  const activeStaff=(employees||[]).filter((x)=>x.active!==false);
  const efiReady=Boolean(bankSafe?.efi?.enabled&&bankSafe?.efi?.clientIdConfigured&&bankSafe?.efi?.clientSecretConfigured);
  const today=()=>new Date().toISOString().slice(0,10);
  const futureDate=(days=7)=>{const d=new Date();d.setDate(d.getDate()+days);return d.toISOString().slice(0,10)};

  function clientForm(item={}){
    const planOpts=`<option value="" data-profile="default">Sem plano</option>${data.plans.map((p)=>`<option value="${attr(p.id)}" data-profile="${attr(text(p.mikrotik_profile)||'default')}"${String(p.id)===String(item.plan_id)?' selected':''}>${attr(`${p.name} · ${money(p.price_cents,true)}`)}</option>`).join('')}`;
    const routerOpts=`<option value="">Sem MikroTik</option>${routers.map((r)=>option(r.id,r.name||r.host,item.router_id)).join('')}`;
    const contract=item.contract_number||nextContract([...clients,...(Array.isArray(state?.client_contracts)?state.client_contracts:[])]),billingMode=text(item.billing_mode)||'boleto',billingBank=text(item.billing_bank_provider),pixStatus=text(item.pix_auto_status)||'Não configurado',customMonthlyCents=Math.max(0,Math.round(Number(item.custom_monthly_cents)||0)),customMonthlyValue=customMonthlyCents?formMoney(customMonthlyCents):'';
    const fixedIp=text(item.ip),mikrotikProfile=text(item.mikrotik_profile)||text(byPlan(item.plan_id)?.mikrotik_profile)||'default';
    const profileNames=[mikrotikProfile,'default',...data.plans.map((p)=>text(p?.mikrotik_profile)),...clients.map((c)=>text(c?.mikrotik_profile))].filter(Boolean).filter((value,index,list)=>list.indexOf(value)===index),profileOptions=profileNames.map((value)=>option(value,value,mikrotikProfile)).join('');
    const billingOption=(value,label,bank,selected)=>`<option value="${attr(value)}" data-bank="${attr(bank)}"${selected?' selected':''}>${attr(label)}</option>`;
    const billingOptions=[
      billingOption('boleto','Boleto bancário — banco padrão','',billingMode==='boleto'&&!billingBank),
      billingOption('boleto','Boleto — Efí Bank','efi',billingMode==='boleto'&&billingBank==='efi'),
      billingOption('boleto','Boleto — Mercado Pago','mercadoPago',billingMode==='boleto'&&billingBank==='mercadoPago'),
      billingOption('pix_due','Pix com vencimento — Efí','efi',billingMode==='pix_due'),
      billingOption('pix_mp','Pix — Mercado Pago','mercadoPago',billingMode==='pix_mp'),
      billingOption('pix_auto','Pix Automático — Efí','efi',billingMode==='pix_auto')
    ].join('');
    const ctos=networkCtos(state).filter((cto)=>cto.active!==false),ctoOptions=`<option value="">Sem CTO vinculada</option>${ctos.map((cto)=>{const summary=ctoPortSummary(cto,clients,contracts,item.id?`client:${Number(item.id)}`:'');return `<option value="${attr(cto.id)}"${String(cto.id)===String(item.cto_id)?' selected':''}>${attr(`${cto.name||'CTO'} · ${summary.available} porta${summary.available===1?'':'s'} livre${summary.available===1?'':'s'}`)}</option>`}).join('')}`;
    const selectedCto=ctos.find((cto)=>String(cto.id)===String(item.cto_id)),selectedSummary=selectedCto?ctoPortSummary(selectedCto,clients,contracts,item.id?`client:${Number(item.id)}`:''):null,portOptions=selectedCto?`<option value="">${selectedSummary?.free?.length?'Selecione uma porta':'Sem porta disponível'}</option>${(selectedSummary?.free||[]).map((port)=>option(port,`Porta ${port}`,item.cto_port)).join('')}`:'<option value="">Selecione a CTO primeiro</option>';
    const efiOperations=item.id?`<fieldset class="form-section span-2"><legend>Efí — recorrência e carnê</legend><div class="form-actions"><button class="btn secondary" type="button" data-action="client-pix-auto" data-id="${attr(item.id)}" ${efiReady?'':'disabled'}>Pix Automático</button><button class="btn secondary" type="button" data-action="client-carnet" data-id="${attr(item.id)}" ${efiReady?'':'disabled'}>Gerar carnê</button></div><p class="hint">Pix Automático: <strong>${attr(pixStatus)}</strong>. ${efiReady?'Efí pronta para estas operações.':'Configure e ative a Efí Bank para liberar estas operações.'}</p></fieldset>`:'';
    if(typeof document!=='undefined')queueMicrotask(()=>{const form=document.querySelector('#client-form');if(form){loadClientMikrotikProfiles(form,form.elements?.router_id?.value,mikrotikProfile);loadClientMikrotikIpState(form,form.elements?.router_id?.value);refreshClientCtoPorts(form,item.cto_port||'');}});
    return `<form id="client-form" class="form-grid" data-original-plan-id="${attr(item.plan_id||'')}" data-original-mikrotik-profile="${attr(text(item.mikrotik_profile))}" data-original-pppoe-username="${attr(text(item.pppoe_username||item.pppoe_user))}" data-original-cto-id="${attr(text(item.cto_id))}" data-original-cto-port="${attr(text(item.cto_port))}" data-ip-manual="0">
      <input type="hidden" name="id" value="${attr(item.id||'')}">
      <input type="hidden" name="custom_monthly_cents" value="${attr(customMonthlyCents)}">
      <input type="hidden" name="latitude" value="${attr(item.latitude??'')}">
      <input type="hidden" name="longitude" value="${attr(item.longitude??'')}">
      <input type="hidden" name="cto_distance_m" value="${attr(item.cto_distance_m??'')}">
      <fieldset class="form-section span-2"><legend>Identificação e contrato</legend><div class="form-grid inner-grid">
        ${field('Nome completo / Razão social','name',item.name,'text','required')}
        ${field('CPF/CNPJ','document',item.document,'text','inputmode="numeric"')}
        ${field('RG / CNI','rg',item.rg,'text','maxlength="30" autocomplete="off"')}
        ${field('Data de nascimento','birth_date',text(item.birth_date||item.date_of_birth).slice(0,10),'date')}
        ${field('Contrato','contract_number',contract,'text','required readonly aria-readonly="true"')}
        ${field('Data de instalação','installation_date',text(item.installation_date||item.activation_date).slice(0,10),'date')}
        ${field('E-mail','email',item.email,'email')}<div class="inline-form">${field('Telefone / WhatsApp','phone',item.phone)}<button class="btn success" type="button" data-client-whatsapp>WhatsApp</button></div>
      </div><p class="hint">O número do contrato é gerado automaticamente pelo Provedor Plus e não pode ser alterado no cadastro.</p></fieldset>
      <fieldset class="form-section span-2"><legend>Endereço</legend><div class="form-grid inner-grid">
        ${field('CEP','zip_code',item.zip_code||item.cep,'text','inputmode="numeric" maxlength="9" autocomplete="postal-code"')}${field('Endereço','address',item.address||item.street)}${field('Número','address_number',item.address_number)}${field('Bairro','neighborhood',item.neighborhood)}${field('Complemento','complement',item.complement)}${field('Cidade','city',item.city)}${field('UF','state',item.state,'text','maxlength="2"')}
      </div><p class="hint" data-client-cep-status></p></fieldset>
      <fieldset class="form-section span-2"><legend>Rede física / CTO</legend><div class="form-grid inner-grid">
        ${selectField('CTO','cto_id',ctoOptions)}${selectField('Porta da CTO','cto_port',portOptions,selectedCto?'required':'disabled')}
        <div class="span-2 form-actions" style="justify-content:flex-start"><button class="btn primary" type="button" data-client-viability>Analisar viabilidade</button><a class="btn secondary" href="/mapa">Abrir mapa da rede</a></div>
      </div><p class="hint" data-client-viability-status>${selectedCto?`${attr(selectedCto.name||'CTO')} · porta ${attr(item.cto_port||'não definida')}${item.cto_distance_m?` · ${attr(item.cto_distance_m)} m do endereço`:''}.`:'CTO e porta são opcionais para cadastros antigos. Ao analisar a viabilidade, o Provedor Plus localiza o endereço e procura automaticamente a primeira CTO próxima com porta disponível.'}</p></fieldset>
      <fieldset class="form-section span-2"><legend>Plano e cobrança</legend><div class="form-grid inner-grid">
        ${selectField('Plano','plan_id',planOpts)}${field('Valor mensal personalizado (R$)','custom_monthly',customMonthlyValue,'text','inputmode="decimal" placeholder="Vazio = valor do plano"')}${field('Dia do vencimento','due_day',item.due_day||10,'number','min="1" max="31"')}
        ${selectField('Status','status',['Ativo','Em atraso','Bloqueado','Suspenso','Cancelado'].map((v)=>option(v,v,item.status||'Ativo')).join(''))}
        ${selectField('Banco preferencial','billing_bank_provider',`<option value="">Padrão do sistema</option>${option('efi','Efí Bank',billingBank)}${option('mercadoPago','Mercado Pago',billingBank)}`)}
        ${selectField('Cobrança automática','billing_mode',billingOptions)}
        <label class="check"><input type="checkbox" name="auto_block" ${checkbox(item.auto_block)?'checked':''}>Bloqueio automático por atraso</label>
        ${field('Dias para bloquear','block_after_days',item.block_after_days||7,'number','min="1" max="90"')}
      </div><p class="hint"><strong>Valor personalizado:</strong> deixe vazio para cobrar o valor normal do plano. Quando preenchido, somente este cliente usa esse valor nas novas mensalidades automáticas, primeira mensalidade proporcional e carnê. Cobranças já emitidas não são alteradas. Boleto pode usar o banco padrão, Efí Bank ou Mercado Pago.</p></fieldset>
      ${efiOperations}
      <fieldset class="form-section span-2"><legend>Acesso PPPoE / MikroTik</legend><div class="form-grid inner-grid">
        ${selectField('MikroTik','router_id',routerOpts)}${selectField('Tipo de conexão','connection_type',['PPPoE','IPoE','Estático'].map((v)=>option(v,v,item.connection_type||'PPPoE')).join(''))}
        ${field('Usuário PPPoE','pppoe_username',item.pppoe_username||item.pppoe_user)}${field('Senha PPPoE','pppoe_password','','password','placeholder="Informe para criar ou trocar; vazio mantém a atual"')}
        ${selectField('Perfil MikroTik','mikrotik_profile',profileOptions)}${field('IP fixo / remoto (opcional)','ip',fixedIp,'text','inputmode="decimal" autocomplete="off" spellcheck="false"')}${field('MAC / Caller-ID','mac_address',item.mac_address)}
      </div><p class="hint" data-client-profile-status>Os profiles serão carregados diretamente do MikroTik selecionado.</p><p class="hint" data-client-ip-status>IP fixo / remoto é opcional. Deixe vazio para clientes que recebem IP quando conectam; preencha somente se quiser definir e validar um remote-address fixo.</p></fieldset>
      ${textareaField('Observações','notes',item.notes)}
      <div class="form-actions span-2">${item.id?'<button class="btn danger" type="button" data-action="delete-client" data-id="'+attr(item.id)+'">Excluir cliente</button>':''}<span class="form-spacer"></span><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar e sincronizar</button></div>
    </form>`;
  }

  function pixAutoForm(item={}){
    const p=byPlan(item.plan_id),amount=item.pix_auto_amount_cents||item.custom_monthly_cents||p?.price_cents||0,status=text(item.pix_auto_status)||'Não configurado';
    return `<form id="pix-auto-form" class="form-grid"><input type="hidden" name="client_id" value="${attr(item.id||'')}">
      ${field('Cliente','client_name',item.name,'text','readonly')}${field('Status atual','current_status',status,'text','readonly')}
      ${field('Início da recorrência','start_date',text(item.pix_auto_start_date).slice(0,10)||today(),'date','required')}${field('Fim da recorrência','end_date',text(item.pix_auto_end_date).slice(0,10),'date')}
      ${field('Valor mensal (R$)','amount',formMoney(amount),'text','required inputmode="decimal"')}${field('ID da recorrência Efí','id_rec',item.pix_auto_id_rec||'','text','readonly')}
      ${item.pix_auto_qr?textareaField('PIX copia e cola da autorização','authorization_pix',item.pix_auto_qr,'readonly'):''}
      <p class="hint span-2">A Efí cria uma autorização mensal. Depois que o cliente aprovar o Pix, use “Consultar aprovação”. A cobrança automática só usa a recorrência quando o status retornar APROVADA.</p>
      <div class="form-actions span-2">${item.pix_auto_id_rec?`<button class="btn secondary" type="button" data-action="refresh-pix-auto" data-id="${attr(item.id)}">Consultar aprovação</button>`:''}<span class="form-spacer"></span><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">${item.pix_auto_id_rec?'Criar nova autorização':'Criar autorização'}</button></div>
    </form>`;
  }

  function carnetForm(item={}){
    const p=byPlan(item.plan_id),amount=item.custom_monthly_cents||p?.price_cents||0;
    return `<form id="carnet-form" class="form-grid"><input type="hidden" name="client_id" value="${attr(item.id||'')}">
      ${field('Cliente','client_name',item.name,'text','readonly')}${field('Contrato','contract_number',item.contract_number||'','text','readonly')}
      ${field('Quantidade de parcelas','installments',6,'number','required min="2" max="24"')}${field('Primeiro vencimento','first_due',futureDate(7),'date','required')}
      ${field('Valor de cada parcela (R$)','amount',formMoney(amount),'text','required inputmode="decimal"')}${field('Descrição','description',`Mensalidades · ${item.name||''}`,'text','required')}
      <p class="hint span-2">O carnê é emitido pela Efí e cada parcela fica registrada nas Mensalidades com o mesmo grupo. Parcelas já existentes no mesmo vencimento impedem a emissão para evitar duplicidade.</p>
      <div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Gerar carnê Efí</button></div>
    </form>`;
  }

  function planForm(item={}){
    return `<form id="plan-form" class="form-grid"><input type="hidden" name="id" value="${attr(item.id||'')}">
      ${field('Nome do plano','name',item.name,'text','required')}${field('Velocidade comercial','speed',item.speed,'text','placeholder="Ex.: 500 Mega"')}
      ${field('Valor mensal','price',formMoney(item.price_cents),'text','required inputmode="decimal"')}${field('Taxa de instalação','installation_fee',formMoney(item.installation_fee_cents),'text','inputmode="decimal"')}
      ${field('Perfil PPP MikroTik','mikrotik_profile',item.mikrotik_profile||'default')}${field('Download (Mbps)','download_mbps',item.download_mbps||'','number','min="0"')}${field('Upload (Mbps)','upload_mbps',item.upload_mbps||'','number','min="0"')}
      <label class="check"><input type="checkbox" name="active" ${item.active===false?'':'checked'}>Plano ativo</label>
      <label class="check"><input type="checkbox" name="portal_visible" ${item.portal_visible===false?'':'checked'}>Mostrar na Área do Cliente</label>
      <label class="check"><input type="checkbox" name="highlighted" ${checkbox(item.highlighted)?'checked':''}>Destacar como oferta</label>
      ${textareaField('Descrição comercial','description',item.description)}
      <div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar plano</button></div>
    </form>`;
  }

  function invoiceForm(item={}){
    const clientOpts=`<option value="">Selecione</option>${clients.map((c)=>option(c.id,`${c.name} · ${c.contract_number||c.document||''}`,item.client_id)).join('')}`;
    return `<form id="invoice-form" class="form-grid"><input type="hidden" name="id" value="${attr(item.id||'')}">
      ${selectField('Cliente','client_id',clientOpts,'required')}${field('Vencimento','due_date',text(item.due_date).slice(0,10),'date','required')}
      ${field('Valor','amount',formMoney(invoiceCents(item)),'text','required inputmode="decimal"')}${field('Referência','reference',item.reference||item.competency||'','text','placeholder="2026-09"')}
      ${selectField('Tipo','billing_type',['Mensalidade','Primeira mensalidade proporcional','Pix com vencimento','Pix Automático','Boleto','Ajuste','Renegociação'].map((v)=>option(v,v,item.billing_type||'Mensalidade')).join(''))}
      ${selectField('Banco emissor','bank_provider',`<option value="">Padrão do sistema</option>${option('efi','Efí Bank',item.bank_provider)}${option('mercadoPago','Mercado Pago',item.bank_provider)}`)}
      ${selectField('Status','status',['Pendente','Agendada','Vencida','Pago','Cancelado'].map((v)=>option(v,v,item.status||'Pendente')).join(''))}
      <label class="check"><input type="checkbox" name="discount_until_due" ${checkbox(item.discount_until_due)?'checked':''}>Desconto se pagar até o vencimento</label>
      ${field('Valor do desconto (R$)','discount',formMoney(item.discount_cents||item.discount_value_cents),'text','inputmode="decimal"')}
      <p class="hint span-2">Desconto condicional até o vencimento é emitido pela Efí. O boleto Mercado Pago não aplica este desconto.</p>
      <label class="check"><input type="checkbox" name="cashback_eligible" ${item.cashback_eligible===false?'':'checked'}>Esta cobrança pode gerar cashback</label>
      ${textareaField('Descrição','description',item.description||'Mensalidade de internet')}
      <div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar mensalidade</button></div>
    </form>`;
  }

  function supportNegotiationForm(options={}){
    const client=options.client||{},invoices=Array.isArray(options.eligibleInvoices)?options.eligibleInvoices:[],modes=Array.isArray(options.paymentModes)?options.paymentModes:[],defaults=options.defaults||{},active=Array.isArray(options.activeNegotiations)?options.activeNegotiations:[];
    const invoiceRows=invoices.map((row)=>`<tr><td><label class="check"><input type="checkbox" name="invoice_ids" value="${attr(row.id)}" data-amount-cents="${attr(Number(row.amountCents)||0)}" checked> ${attr(row.reference||row.id)}</label></td><td>${attr(row.dueDate||row.dueDateRaw||'—')}</td><td>${Number(row.daysOverdue)||0} dias</td><td>${attr(row.total||money(row.amountCents,true))}</td></tr>`).join('');
    const modeOptions=modes.map((mode)=>option(mode.id,mode.label,defaults.paymentMode)).join('');
    const installmentOptions=Array.from({length:12},(_,i)=>option(i+1,i===0?'À vista':`${i+1} parcelas`,defaults.installments||1)).join('');
    const activeHtml=active.length?`<div class="result-errors span-2"><strong>Acordos ativos/recentes</strong><ul>${active.map((row)=>`<li>${attr(row.protocol||row.id)} · ${attr(row.status||'Ativo')} · ${money(Number(row.totalCents)||0,true)}</li>`).join('')}</ul></div>`:'';
    if(typeof document!=='undefined')queueMicrotask(()=>{const form=document.querySelector('#support-negotiation-form');if(form)updateSupportNegotiationPreview(form)});
    return `<form id="support-negotiation-form" class="form-grid"><input type="hidden" name="client_id" value="${attr(client.id||'')}">
      <article class="settings-card span-2"><div class="panel-title"><div><span>Atendimento financeiro</span><h3>${attr(client.name||'Cliente')}</h3></div><span class="clean-badge">Contrato ${attr(client.contract||'—')}</span></div><p class="hint">Total vencido disponível: <strong>${attr(options.originalTotal||money(options.originalCents||0,true))}</strong>. O acordo preserva as faturas antigas como renegociadas e registra protocolo e atendente.</p></article>
      ${activeHtml}
      <fieldset class="form-section span-2"><legend>Faturas vencidas</legend>${invoiceRows?`${table(["Fatura", "Vencimento", "Atraso", "Valor"],invoiceRows)}`:'<p class="hint">Não há faturas vencidas disponíveis para negociação.</p>'}</fieldset>
      <fieldset class="form-section span-2"><legend>Condição do acordo</legend><div class="form-grid inner-grid">
        ${selectField('Tipo de desconto','discount_type',`${option('percent','Percentual (%)',defaults.discountType||'percent')}${option('fixed','Valor fixo (R$)',defaults.discountType)}`)}
        ${field('Desconto (%)','discount_percent',Number(defaults.discountPercent)||0,'number','min="0" max="100" step="0.01"')}
        ${field('Desconto em R$','discount_amount','','text','inputmode="decimal" placeholder="0,00"')}
        ${selectField('Quantidade','installments',installmentOptions)}
        ${field('Entrada (R$)','entry',formMoney(defaults.entryCents||0),'text','inputmode="decimal"')}
        ${field('Juros ao mês (%)','interest_percent',Number(defaults.interestPercent)||0,'number','min="0" max="20" step="0.01"')}
        ${field('Primeiro vencimento','first_due_date',text(defaults.firstDueDate).slice(0,10),'date','required')}
        ${selectField('Forma de pagamento','payment_mode',modeOptions,'required')}
      </div><p class="hint">Em 1 parcela, a entrada e os juros são ignorados. Em parcelamento, a entrada é cobrada primeiro e as demais parcelas seguem o vencimento mensal do cliente.</p></fieldset>
      <article class="settings-card span-2"><div class="panel-title"><div><span>Prévia do acordo</span><h3>Conferir antes de confirmar</h3></div></div><div class="detail-grid"><article><span>Dívida selecionada</span><strong data-negotiation-preview="original">${money(options.originalCents||0,true)}</strong></article><article><span>Desconto</span><strong data-negotiation-preview="discount">R$ 0,00</strong></article><article><span>Juros</span><strong data-negotiation-preview="interest">R$ 0,00</strong></article><article><span>Entrada</span><strong data-negotiation-preview="entry">—</strong></article><article><span>Pagamento</span><strong data-negotiation-preview="installments">À vista</strong></article><article><span>Total final</span><strong data-negotiation-preview="total">${money(options.originalCents||0,true)}</strong></article></div><p class="hint" data-negotiation-preview-note>Altere as condições acima para visualizar o acordo antes de confirmar.</p></article>
      ${textareaField('Observação do acordo','note','','maxlength="500" placeholder="Motivo, autorização ou observação do atendimento"')}
      <div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit" ${invoiceRows&&modeOptions?'':'disabled'}>Confirmar acordo</button></div>
    </form>`;
  }

  function manualPaymentForm(item={}){
    return `<form id="manual-payment-form" class="form-grid"><input type="hidden" name="id" value="${attr(item.id||'')}">
      ${selectField('Forma de pagamento','payment_method',['Pix','Dinheiro','Cartão','Transferência','Boleto','Outro'].map((v)=>option(v,v,'Pix')).join(''))}
      ${field('Data/hora da baixa','paid_at',new Date().toISOString().slice(0,16),'datetime-local','required')}
      ${textareaField('Observação da baixa','payment_note','')}
      <div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn success" type="submit">Confirmar baixa</button></div>
    </form>`;
  }

  function cashbackRulesForm(){const s=state.settings||{};return `<form id="cashback-rules-form" class="form-grid"><label class="check span-2"><input type="checkbox" name="cashback_enabled" ${checkbox(s.cashback_enabled)?'checked':''}>Ativar cashback após pagamento PIX</label>${selectField('Cálculo','cashback_mode',`${option('percent','Percentual',s.cashback_mode||'percent')}${option('fixed','Valor fixo',s.cashback_mode)}`)}${field('Percentual (%)','cashback_rate',Number(s.cashback_rate)||0,'number','min="0" max="100" step="0.01"')}${field('Valor fixo (R$)','cashback_fixed',formMoney(s.cashback_fixed_cents),'text','inputmode="decimal"')}<div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar regras</button></div></form>`;}
  function cashbackAdjustForm(){return `<form id="cashback-adjust-form" class="form-grid">${selectField('Cliente','client_id',`<option value="">Selecione</option><option value="all">Todos os clientes</option>${clients.map((c)=>{const cents=Number.isFinite(Number(c.cashback_balance_cents))?Math.max(0,Math.round(Number(c.cashback_balance_cents))):Math.max(0,Math.round((Number(c.cashback_balance)||0)*100));return option(c.id,`${c.name} · Saldo ${money(cents,true)}`,'')}).join('')}`,'required')}${selectField('Operação','operation',`${option('add','Adicionar saldo','add')}${option('remove','Retirar saldo','')}`)}${field('Valor (R$)','amount','','text','required inputmode="decimal"')}${selectField('Motivo','reason',`<option value="">Selecione o motivo</option>${['Compensação por instabilidade na internet','Compensação por falta de internet','Bonificação de um mês grátis de internet','Desconto especial','Bonificação promocional','Ajuste de saldo'].map(reason=>option(reason,reason,'')).join('')}<option value="__other">Outros</option>`,'required')}<div class="span-2" data-cashback-custom-reason hidden>${field('Motivo personalizado','reason_custom','','text','disabled minlength="3"')}</div><p class="hint span-2">O saldo exibido vem da carteira atual do cliente. Ao retirar, o sistema impede que o saldo fique negativo.</p><div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Confirmar movimentação</button></div></form>`;}

  function routerForm(item={}){return `<form id="router-form" class="form-grid"><input type="hidden" name="id" value="${attr(item.id||'')}">${field('Nome','name',item.name||'MikroTik','text','required')}${field('Host público / DDNS','host',item.host,'text','required')}${field('Porta HTTPS','port',item.port||443,'number','min="1" max="65535"')}${field('Usuário','username',item.username,'text','required')}${field('Senha do MikroTik','password','','password',item.id?'placeholder="Deixe em branco para manter"':'required')}${field('Método','connection_method','REST HTTPS','text','readonly')}<label class="check"><input type="checkbox" name="active" ${item.active===false?'':'checked'}>Roteador ativo</label><label class="check"><input type="checkbox" name="allow_self_signed" ${checkbox(item.allow_self_signed)?'checked':''}>Certificado próprio cadastrado</label><p class="hint span-2">A Cloudflare exige acesso HTTPS público ao RouterOS 7. A credencial é armazenada separadamente e não aparece no estado do painel.</p><div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar MikroTik</button></div></form>`;}

  function protocolForm(){
    const staffOpts=`<option value="">Não atribuído</option>${activeStaff.map((x)=>option(x.id,`${x.name} · ${x.role}`,'' )).join('')}`;
    const techOpts=`<option value="">A definir</option>${activeStaff.map(x=>option(x.id,`${x.name} · ${x.role}`,'' )).join('')}`;
    return `<form id="protocol-form" class="form-grid">${selectField('Cliente','clientId',`<option value="">Sem cliente específico</option>${clients.map((c)=>option(c.id,c.name,'')).join('')}`)}${selectField('Tipo de serviço','service_type','<option value="">Selecione o serviço</option>'+TICKET_SERVICE_TYPES.map(v=>option(v,v,'')).join(''),'required')}${selectField('Categoria','category',['Sem internet','Internet lenta','Queda constante','Wi-Fi','Financeiro','Mudança de endereço','Troca de equipamento','Instalação','Cancelamento','Outros'].map((v)=>option(v,v,'')).join(''))}${field('Assunto','subject','','text','required')}${selectField('Prioridade','priority',['Baixa','Normal','Alta','Urgente'].map((v)=>option(v,v,'Normal')).join(''))}${selectField('Status','status',['Aberto','Em atendimento','Aguardando cliente','Aguardando técnico'].map((v)=>option(v,v,'Aberto')).join(''))}${selectField('Responsável pelo atendimento','assigned_user_id',staffOpts)}${selectField('Técnico responsável','technician_user_id',techOpts)}${field('Agendar visita','scheduled_at','','datetime-local')}${textareaField('Detalhes','details','','required placeholder="Descreva o problema, testes e observações"')}<div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Abrir chamado</button></div></form>`;
  }

  function employeeForm(item={}){return `<form id="employee-form" class="form-grid"><input type="hidden" name="id" value="${attr(item.id||'')}">${field('Nome','name',item.name,'text','required')}${field('Usuário / e-mail','login',item.email,'text','required')}${field(item.id?'Nova senha':'Senha inicial','password','','password',item.id?'placeholder="Deixe em branco para manter"':'required minlength="8"')}${field('Telefone','phone',item.phone)}${selectField('Perfil','role',['admin','atendente','tecnico'].map((v)=>option(v,v,item.role||'atendente')).join(''))}<label class="check"><input type="checkbox" name="active" ${item.active===false?'':'checked'}>Usuário ativo</label><fieldset class="span-2"><legend>Permissões</legend><div class="check-grid">${PERMISSIONS.map((p)=>`<label class="check"><input type="checkbox" name="permissions" value="${p}" ${(item.role==='admin'||(item.permissions||[]).includes(p))?'checked':''}>${p}</label>`).join('')}</div></fieldset><div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar funcionário</button></div></form>`;}

  function storyForm(item={}){return `<form id="story-form" class="form-grid"><input type="hidden" name="id" value="${attr(item.id||'')}">${field('Título','title',item.title,'text','required maxlength="80"')}${selectField('Formato','mediaType',['text','image','video'].map((v)=>option(v,v,item.mediaType||'text')).join(''))}${field('URL da mídia (HTTPS)','mediaUrl',item.mediaUrl,'url')}${field('Texto do botão','actionLabel',item.actionLabel)}${field('URL do botão (HTTPS)','actionUrl',item.actionUrl,'url')}${selectField('Público','audience',`${option('all','Todos',item.audience||'all')}${option('active','Clientes ativos',item.audience)}${option('blocked','Clientes bloqueados',item.audience)}`)}${selectField('Plano específico','planId',`<option value="">Todos os planos</option>${data.plans.map((p)=>option(p.id,p.name,item.planId)).join('')}`)}${field('Cidade específica','city',item.city)}${field('Início','startAt',text(item.startAt).slice(0,16),'datetime-local')}${field('Fim','endAt',text(item.endAt).slice(0,16),'datetime-local')}<label class="check"><input type="checkbox" name="active" ${item.active===false?'':'checked'}>Publicidade ativa</label>${textareaField('Mensagem','message',item.message,'maxlength="400"')}<div class="form-actions span-2"><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar publicidade</button></div></form>`;}

  function efiForm(){const e=bankSafe.efi||{},configured=Boolean(e.clientIdConfigured||e.clientSecretConfigured||e.certificateConfigured||e.pixKey);return `<form id="efi-form" class="form-grid"><label class="check span-2"><input type="checkbox" name="enabled" ${e.enabled?'checked':''}>Ativar Efí</label>${selectField('Ambiente','environment',`${option('production','Produção',e.environment)}${option('sandbox','Homologação',e.environment)}`)}${field('Client ID','clientId','','text',`placeholder="${e.clientIdConfigured?'Configurado — deixe vazio para manter':'Informe o Client ID'}"`)}${field('Client Secret','clientSecret','','password',`placeholder="${e.clientSecretConfigured?'Configurado — deixe vazio para manter':'Informe o Client Secret'}"`)}${field('Senha do certificado','certificatePassword','','password',`placeholder="${e.certificatePasswordConfigured?'Configurada — deixe vazio para manter':'Senha do P12/PFX'}"`)}<label>Certificado P12/PFX<input name="certificate" type="file" accept=".p12,.pfx,application/x-pkcs12"></label>${field('Chave PIX','pixKey',e.pixKey)}${field('Agência recebedora','pixAutoReceiverAgency',e.pixAutoReceiverAgency)}${field('Conta recebedora','pixAutoReceiverAccount',e.pixAutoReceiverAccount)}${field('Webhook URL','webhookUrl',e.webhookUrl,'url')}<div class="form-actions span-2">${configured?'<button class="btn danger" type="button" data-action="delete-efi">Remover integração</button>':''}<span class="form-spacer"></span><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar Efí</button></div></form>`;}
  function mpForm(){const m=bankSafe.mercadoPago||{},configured=Boolean(m.accessTokenConfigured||m.publicKey||m.webhookSecretConfigured);return `<form id="mp-form" class="form-grid"><label class="check span-2"><input type="checkbox" name="enabled" ${m.enabled?'checked':''}>Ativar Mercado Pago</label>${selectField('Ambiente','environment',`${option('production','Produção',m.environment)}${option('sandbox','Teste',m.environment)}`)}${field('Public Key','publicKey',m.publicKey||'')}${field('Access Token','accessToken','','password',`placeholder="${m.accessTokenConfigured?'Configurado — deixe vazio para manter':'Informe o Access Token'}"`)}${field('Chave secreta do Webhook','webhookSecret','','password',`placeholder="${m.webhookSecretConfigured?'Configurada — deixe vazio para manter':'Informe se já possuir'}"`)}<div class="form-actions span-2">${m.webhookSecretConfigured?'<button class="btn secondary" type="button" data-action="delete-mp-webhook">Remover chave Webhook</button>':''}${configured?'<button class="btn danger" type="button" data-action="delete-mp">Remover integração</button>':''}<span class="form-spacer"></span><button class="btn secondary" type="button" data-action="close-modal">Cancelar</button><button class="btn primary" type="submit">Salvar Mercado Pago</button></div></form>`;}

  return {clientForm,pixAutoForm,carnetForm,planForm,invoiceForm,supportNegotiationForm,manualPaymentForm,cashbackRulesForm,cashbackAdjustForm,routerForm,protocolForm,employeeForm,storyForm,efiForm,mpForm};
}
