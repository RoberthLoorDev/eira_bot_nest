# Roadmap del proyecto (`eira_bot`)

## Visión
**Eira** es una asistente contable personal (*contadora de confianza y amiga*, no un Excel frío) para gestionar gastos, ingresos, ahorros e inversiones por chat. Prioriza **eficiencia de tokens** (combinando botones rápidos sin IA con llamadas puntuales en JSON y modelos económicos/gratuitos) y guarda toda fecha en **UTC** para adaptarse a la zona horaria de cada usuario fuera de Ecuador.

## Notas de trabajo y arquitectura
- **Sin orden rígido**: los bloques de abajo son áreas temáticas, no fases secuenciales; puedes tomar cualquier ítem en el orden que prefieras (solo se respetan dependencias obvias).
- **Sin BD vectorial por ahora**: consultas y sumas por fecha o categoría se resuelven con SQL exacto en PostgreSQL; el historial corto se gestiona con `conversation_state`.
- **Híbrido menú + lenguaje natural**: botones y comandos responden en código (0 tokens); texto libre, audio, fotos y PDFs usan extracción estructurada en 1 llamada.

---

## 1. Onboarding, usuarios y flujo conversacional
- [ ] **Términos y registro inicial**: al detectar un `telegramId` nuevo, mostrar Términos y Condiciones (link rápido en Notion al inicio, página propia después) antes de pedir el nombre; saludo cordial a usuarios existentes.
- [ ] **Zonas horarias (UTC)**: ✅ guardado en UTC y conversión/formato a `user.timezone` con `date-fns-tz` en `records-ai`; pendiente: preguntar país/ciudad en el registro inicial y permitir cambiar la timezone por comando, texto o nota de voz (ej. *"cámbiame la zona, estoy de vacaciones en Madrid"*).
- [ ] **Menú guiado + confirmación conversacional**: ✅ menú completo, botones de movimientos y tarjeta previa con `[✅ Guardar] [🏷️ Cambiar categoría] [❌ Cancelar]`; pendiente: corregir categoría después de guardar.

## 2. Categorías, movimientos y consultas
- [ ] **Categorías flexibles**: ✅ categorías por defecto (`gasto`, `ingreso`, `ahorro`), crear/listar por menú, texto o voz y elegir/crear por botones si falta al registrar; pendiente: evaluar `inversion` y editar/eliminar categorías.
- [x] **Registros por texto natural**: crear movimientos con contexto completo en 1 llamada de IA (ej. *"saldo de $25 de mando PS5 en Navidad"*).
- [x] **Consultas en lenguaje natural**: responder preguntas sobre gastos/ingresos por categoría o período (*hoy, ayer, últimos 10/15/30 días, mes pasado*, fechas exactas, días de la semana y comparaciones entre períodos en `records-queries`).
- [ ] **Buscar y actualizar categorías y movimientos** *(próxima tarea)*: renombrar o cambiar tipo de categorías y buscar movimientos por texto/fecha para editar cualquier campo (monto, descripción, fecha, hora o mover a otra categoría); si hay ambigüedad o falta un dato, Eira pregunta para responder por texto/voz o muestra botones (ej. categorías disponibles al mover un movimiento).

## 3. Inteligencia financiera, alertas y reportes
- [ ] **Límites de presupuesto y categorías vigiladas**: `budgetLimit` opcional por categoría con alertas progresivas sin bloquear gastos (preventiva ~80% 🟡, límite cercano/excedido 🔴) + flag de *"adviérteme sobre esta categoría"*.
- [ ] **Control de gastos hormiga**: flag/check en BD para marcar categorías de gastos pequeños (snacks, compras menores) y destacarlos en consultas y análisis.
- [ ] **Resumen automático mensual + mejores prácticas**: informe enviado el día 1 de cada mes con resumen del mes anterior, análisis de gastos hormiga innecesarios y consejos basados en buenas prácticas de finanzas personales.

## 4. Multimodal (Audio, Fotos y PDF)
- [x] **Entrada por notas de voz (STT)**: transcribir audios con Groq `whisper-large-v3-turbo` (máx. 30s, `.ogg` directo sin `ffmpeg`) conectados al mismo flujo de registro, consultas y comparaciones (`voice-stt`).
- [ ] **Respuestas en audio (TTS, opcional/bajo costo)**: que Eira pueda responder con notas de voz en Telegram, Web y Móvil; investigar opciones gratuitas o muy económicas frente a alternativas caras como ElevenLabs.
- [ ] **Lectura de fotos**: interpretar facturas de compra y comprobantes de depósito/transferencia bancaria (distinguiendo gasto vs ingreso sin conectar cuentas bancarias).
- [ ] **Soporte y generación de PDF**: leer PDFs enviados por el usuario y generar reportes PDF mensuales con alertas de presupuesto y detalle de gastos hormiga.

## 5. Plataformas e infraestructura (mediano/largo plazo)
- [ ] **Monorepo + Web App (Dashboard SPA)**: convertir el repo en monorepo con una web de vista única (tablas y gráficos dinámicos que se adaptan a las categorías de cada usuario, filtros y chat integrado).
- [ ] **App Móvil (React Native — Android e iOS)**: mismo dashboard con métricas filtrables, chat integrado y **widget en pantalla de inicio** para abrir micrófono o cámara en 1 toque.
- [ ] **Despliegue en VPS propio**: montar backend y BD en un VPS (~2 GB RAM) cuidando librerías ligeras (especialmente al generar PDFs).
- [ ] **Ayuda interactiva / enciclopedia de Eira (baja prioridad / futuro)**: responder preguntas de uso de la app (*"¿cómo cambio mi zona horaria?"*, *"¿cómo creo una categoría?"*, *"¿cómo consulto gastos?"*), evaluando una BD vectorial / RAG ligero solo para documentación de ayuda si el manual crece demasiado para un prompt.
