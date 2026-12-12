// htmx desde npm (ya no por CDN). Debe exponerse como global ANTES de cargar las extensiones:
// htmx-ext-sse se registra llamando a window.htmx.defineExtension(...).
import htmx from 'htmx.org';

window.htmx = htmx;
export default htmx;
