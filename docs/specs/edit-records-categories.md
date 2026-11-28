# Buscar y actualizar categorías y movimientos
Estado: completada

## Requisitos
- **Actualizar movimientos** por lenguaje natural (texto o voz) o flujo guiado con botones: editar **monto**, **descripción**, **fecha**, **hora** (`HH:mm` en `user.timezone`, guardado en UTC) o **mover a otra categoría** (incluyendo botones con categorías disponibles).
- **Encontrar registros sin saturar el chat**: selector paginado de **10 movimientos por página** con botones (`[⬅️ Ant] [Sig ➡️]`), filtros rápidos (`[📅 Hoy] [📅 Ayer] [📅 Este mes]`), búsqueda SQL por palabra clave (`ILIKE`) y selección por número (`#1, #2...`) desde una consulta reciente.
- **Actualizar categorías** por texto, voz o botones: **renombrar** (validando duplicados y longitud) y **cambiar tipo** (`gasto | ingreso | ahorro`), preguntando si la categoría no existe o falta el dato.
- **Confirmación Antes → Después**: antes de aplicar cualquier actualización de movimiento o categoría, mostrar tarjeta comparando los campos modificados (`Antes → Después`) con `[✅ Confirmar]` y `[❌ Cancelar]`.
- **Soporte de voz y texto en cada paso**: cuando Eira pregunte qué dato cambiar o cuál registro elegir, el usuario puede responder con botón, texto o nota de voz.
- Fuera de alcance: eliminar categorías (requiere reasignación de movimientos vinculados), crear categoría nueva desde la pantalla de edición, editar `budgetLimit`/emoji y historial de auditoría de cambios.

## Investigación
**Conceptos clave:**
- `Paginación OFFSET/LIMIT`: traer solo 10 filas por página desde PostgreSQL (`take: 10, skip: offset`) evitando superar el límite de 4,096 caracteres de Telegram.
- `Soft delete`: marcar `isDeleted: true` + `deletedAt` en lugar de borrar la fila físicamente (mantiene integridad contable).

### Cómo sumar intents de edición en `AiService` (`openai/gpt-oss-20b`)
- **Opción A — Ampliar el prompt unificado (7 intents en total)**: añadir `edit_record` y `edit_category` al esquema `zod` actual con campos de búsqueda/cambio (`searchQuery`, `recordIndex`, `newName`, `newType`, `newAmount`, `newDescription`, `newCategoryName`, `newDate`, `newTime`), resolviendo paginación, botones, selección y confirmación en backend a **0 tokens**.
  - *Costo/límites*: máximo 1 llamada Groq (~480–550 tokens entrada) al editar por lenguaje natural; 0 llamadas en flujo por botones.
  - *Encaje*: seguimos bajo el umbral (~8–10 intents) donde un modelo 20B mantiene alta precisión, sin duplicar RPD ni latencia.
- **Opción B — Router previo + prompt dedicado a edición (2 llamadas)**: una llamada clasifica y otra extrae cambios.
  - *Costo/límites*: duplica peticiones (RPD), latencia y tokens de razonamiento de salida en `openai/gpt-oss-20b`.
  - *Encaje*: prematuro con 7 intents; se reservará para cuando pasemos de ~10–12 intents.

### Decisión
- **Elegida: Opción A (Prompt unificado de 7 intents + selector paginado de 5 en 5 en backend + tarjeta `Antes → Después`)**.
- **Por qué**: mantiene el principio de 0–1 llamada de IA, usa `conversation_state` (TTL 5 min) para recordar el registro seleccionado y los últimos IDs consultados, y respeta el límite de 64 bytes en `callback_data` (`ed:r:<uuid>` = 41 bytes, `ed:pg:<filtro>:<offset>` ≤ 16 bytes).

## Spec
### Flujo
1. **Desde consulta reciente (`#1, #2...`)**:
   `formatQueryReport` numera los movimientos (`#1..#15`) y guarda sus `recordIds` en `conversation_state` (`lastListedRecordIds`, 5 min). Si el usuario dice *"el 2 muévelo a Navidad"*, se resuelve directo sin buscar en BD.
2. **Edición de movimiento (`edit_record` o `✏️ Editar`)**:
   - **Sin registro específico**: muestra últimos 5 movimientos como botones (`ed:r:<uuid>`) + `[⬅️ Ant] [Sig ➡️]` + `[📅 Hoy] [📅 Ayer] [📅 Este mes]` + opción de escribir/dictar palabra clave.
   - **Con pista (`searchQuery` / rango)**: busca en PostgreSQL (`ILIKE`, `isDeleted: false`). Si hay 1 coincidencia y ya vienen cambios → tarjeta `Antes → Después`; si hay varias → botones paginados de 5 en 5.
   - **Ficha del movimiento seleccionado**: muestra detalle + botones `[💰 Monto] [📝 Descripción] [📅 Fecha] [⏰ Hora] [🏷️ Categoría] [🗑️ Eliminar] [❌ Cancelar]`, **y** permite dictar/escribir el cambio libre sobre ese movimiento.
   - **Confirmación (`ed:ok`)**: muestra `Antes → Después` → usuario confirma → `RecordsService.updateForUser(...)` (o `softDeleteForUser`) → limpia estado → responde confirmación + menú.
3. **Edición de categoría (`edit_category`)**:
   - Si no especificó categoría o no existe → avisa y muestra botones con sus categorías (`ed:c:<uuid>`).
   - Al elegir categoría (o si viene con cambios): botones `[✏️ Renombrar] [🔄 Cambiar tipo] [❌ Cancelar]` → pide valor si falta → muestra tarjeta `Antes → Después` → `CategoriesService.updateForUser(...)` (validando duplicados y longitud).

### Casos borde
- [x] Categoría a renombrar ya existe (sin distinguir mayúsculas) o supera 100 caracteres → avisar sin cerrar el flujo y pedir otro nombre.
- [x] Hora inválida al editar hora (ej. `25:99`) → pedir formato válido `HH:mm` (ej. `14:30` o `9:15`) y conservar la fecha local original en `user.timezone` convertida a UTC.
- [x] Cambio de fecha en registro existente → preservar la hora local original del registro en `user.timezone` y recalcular UTC.
- [x] Sesión expirada (`> 5 min`) al pulsar `[✅ Confirmar]` → `answerCbQuery()` avisando que expiró y volver al menú sin modificar la BD.
- [x] Búsqueda por palabra clave sin resultados → avisar y ofrecer botones de filtros rápidos (`Hoy`, `Ayer`, `Este mes`) o últimos 10.
- [x] Movimiento movido a categoría de distinto tipo (ej. gasto → ahorro) → permitido explícitamente mostrando el cambio de categoría y tipo en la tarjeta `Antes → Después`.

### Plan
- [x] Ampliar `src/common/datetime.util.ts` con helpers para actualizar solo la fecha (conservando hora local) o solo la hora `HH:mm` (conservando fecha local) en `user.timezone` → UTC + tests.
- [x] Ampliar `ConversationModule` (`PendingAction` y `ConversationPendingData` para selección paginada de 10 en 10, `editingRecordId`, `editingCategoryId`, `recordPatch`, `categoryPatch` y `lastListedRecordIds`).
- [x] Ampliar `CategoriesModule` (`updateCategory` en repository/service validando duplicados/longitud) y `RecordsModule` (`findActiveById`, `searchPaginated`, `updateForUser`, `softDeleteForUser`) + tests unitarios.
- [x] Ampliar `AiModule` (`ai.types.ts`, `ai.schema.ts`, `ai.service.ts`) con `edit_record` y `edit_category` + tests en `ai.service.spec.ts`.
- [x] Crear helpers de teclado/tarjetas `Antes → Después` en `src/telegram/telegram.edit.ts` y `src/telegram/telegram.edit.handler.ts`, y conectar callbacks (`ed:*`), numeración `#1..#15` en reportes y respuestas por texto/voz.
- [x] Verificar con `tsc --noEmit`, `eslint`, `jest` y `nest build` (más prueba en vivo del prompt contra Groq).
