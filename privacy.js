// Public beta notices. No telemetry or contribution endpoint.
(()=>{
 const root=document.querySelector('.footer-privacy');
 const en=()=>document.documentElement.lang==='en';
 const t=(es,english)=>en()?english:es;
 const panel=document.createElement('div');
 panel.id='billocate-info';root.append(panel);
 function renderInfo(){
  const opened=[...panel.querySelectorAll('details')].map(d=>d.open);
  panel.replaceChildren();
  root.querySelector('summary').textContent=t('Privacidad, ajustes y ayuda','Privacy, settings and help');
  function section(title,...lines){
   const box=el('details',{});box.open=!!opened[panel.children.length];
   box.append(el('summary',{},title));
   for(const line of lines)box.append(el('p',{},line));
   panel.append(box);return box;
  }
  function link(box,url,title){
   const a=el('a',{href:url,target:'_blank',rel:'noopener noreferrer'},title);
   box.append(el('p',{},a));
  }
  const privacy=section(t('Política de privacidad','Privacy policy'),
   t('17 de diciembre de 2026 · Billocate procesa las fotos y el texto en este dispositivo. No los recibimos ni los usamos para entrenar modelos. No tienes que crear una cuenta y no usamos análisis de actividad.','December 17, 2026 · Billocate processes photos and text on this device. We do not receive them or use them for training. No account is required and we do not track your activity.'),
   t('Al abrir la web o descargar recursos, GitHub Pages registra tu dirección IP por seguridad. Si copias o compartes un resumen, revisa los nombres e importes antes de enviarlo. La aplicación que elijas recibirá lo que compartas.','When you visit the site or download assets, GitHub Pages logs your IP address for security. Check names and amounts before copying or sharing a summary. The app you choose receives what you share.'));
  link(privacy,'https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement',t('Privacidad de GitHub','GitHub privacy statement'));
  const settings=section(t('Ajustes de privacidad','Privacy settings'),
   t('El navegador recuerda el idioma, el tema y el aviso del escáner. Guardar borrador es opcional. Incluye nombres, productos, importes y asignaciones, sin fotos ni texto OCR original. Quien use este perfil del navegador podría verlo.','Your browser remembers language, theme and the scanner notice. Optional drafts include names, items, amounts and assignments. Photos and raw OCR text are excluded. Anyone with access to this browser profile may see the draft.'),
   t('Puedes borrar el borrador en el paso 1. Para quitar las preferencias y los recursos descargados, borra los datos del sitio en el navegador. Esto puede afectar a otras páginas del mismo dominio.','You can delete the draft in step 1. Clear site data in your browser to remove preferences and downloaded resources. This may affect other pages on the same domain.'));
  settings.append(btn(t('Administrar borrador','Manage draft'),()=>{
   document.querySelector('.step-button')?.click();
   const control=document.querySelector('.draft-control');control.open=true;
   control.querySelector('summary').focus();control.scrollIntoView({block:'center'});
  }));
  section(t('Condiciones de uso','Terms of use'),
   t('Esta beta gratuita estima el reparto y no procesa pagos. Usa solo recibos que tengas permiso para manejar. Compara productos, cantidades, impuestos, cargos, propinas y total con el original antes de compartir. Una suma correcta puede ocultar errores de lectura.','This free beta estimates each share and does not process payments. Only use receipts you have permission to handle. Check items, quantities, tax, charges, tips and the total against the original before sharing. Matching totals can hide reading errors.'));
  const about=section(t('Acerca de Billocate','About Billocate'),
   t('Beta 1.24 · BLC es nuestro clasificador de líneas. Ayuda a detectar posibles cargos o pagos entre los productos. Tú decides qué corregir.','Beta 1.24 · BLC is our receipt line classifier. It helps spot possible charges or payments among the items. You decide what to correct.'));
  const licenses=section(t('Licencias de terceros','Third-party licenses'));
  for(const [name,path] of [['PaddleOCR','ppocr/assets/licenses/PaddleOCR-LICENSE.txt'],['ONNX Runtime','ppocr/assets/licenses/onnxruntime-LICENSE.txt'],['ONNX notices','ppocr/assets/licenses/onnxruntime-ThirdPartyNotices.txt'],['Arcships','ppocr/assets/licenses/arcships-LICENSE.txt'],['Arcships notices','ppocr/assets/licenses/arcships-NOTICE.txt'],['Tesseract.js','ocr/LICENSE-tesseract-js.md'],['Tesseract core','ocr/LICENSE-core'],['Tesseract data','ocr/LICENSE-tessdata']])link(licenses,'vendor/'+path,name);
  const contact=section(t('Contacto y comentarios','Contact and feedback'),t('Los informes en GitHub son públicos. Usa ejemplos ficticios. No adjuntes facturas ni datos personales.','GitHub reports are public. Use fictional examples. Do not attach receipts or personal information.'));
  link(contact,'https://github.com/juanmorenog12/billocate-beta/issues',t('Abrir GitHub Issues','Open GitHub Issues'));
 }
 renderInfo();document.addEventListener('cuenta-language-change',renderInfo);
})();
