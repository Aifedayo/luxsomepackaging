(() => {
'use strict';
const token=sessionStorage.getItem('luxsomeAdminToken');
if(!token){location.replace('/admin/login/');return;}
const form=document.getElementById('bankForm'), notice=document.getElementById('notice'), button=form.querySelector('button');
const url=window.LUXSOME.apiBase+'/admin/store/bank-settings';
async function api(method,body){const response=await fetch(url,{method,cache:'no-store',headers:{Authorization:'Bearer '+token,Accept:'application/json',...(body?{'Content-Type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});if(response.status===401){sessionStorage.removeItem('luxsomeAdminToken');location.replace('/admin/login/');throw Error('Session expired');}const data=await response.json();if(!response.ok||!data.success)throw Error(data.message||'Request failed');return data;}
async function load(){try{notice.textContent='Loading settings…';const {settings}=await api('GET');for(const key of ['bank_name','account_name','account_number'])form.elements[key].value=settings?.[key]||'';button.disabled=false;notice.textContent='';}catch(e){notice.textContent=e.message;}}
form.addEventListener('submit',async e=>{e.preventDefault();if(!form.reportValidity()||!confirm('Save these bank details? Verify the account number before continuing.'))return;button.disabled=true;try{await api('POST',Object.fromEntries(new FormData(form)));notice.textContent='Bank details saved. Customer bank transfer remains disabled.';}catch(e){notice.textContent=e.message;}finally{button.disabled=false;}});load();
})();
