// Punto de entrada de Vite. El orden de los imports importa (se evalúan de arriba abajo).
import './htmx.js';          // 1. htmx + window.htmx
import 'htmx-ext-sse';       // 2. tiempo real (Server-Sent Events): hx-ext="sse"
