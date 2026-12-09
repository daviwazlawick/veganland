import './env.js';
import { logApiUsage } from './db.js';

const ANTHROPIC_API_KEY = process.env.ANTHROPIC_API_KEY || '';
const MODEL_INSPECTION = process.env.CLAUDE_MODEL_INSPECTION || 'claude-haiku-4-5-20251001';
const MODEL_ANALYSIS = process.env.CLAUDE_MODEL_ANALYSIS || 'claude-sonnet-4-6';

export function hasAnthropicApiKey() {
  return ANTHROPIC_API_KEY.trim().length > 0;
}

export async function parsePlanFromImage(imageBase64, language, mediaType = null) {
  if (!hasAnthropicApiKey()) throw new Error('ANTHROPIC_API_KEY not configured');
  const { data, type } = stripDataUri(imageBase64);
  const resolvedType = mediaType || type || detectMediaType(data);
  const lang = responseLanguage(language);

  const prompt = `You are a nutrition data extractor. The user uploaded a document or image showing a personal nutrition plan, dietary prescription, or nutrition goals.

Extract the following DAILY nutrition targets (not per-meal, not per-100g — total daily goals). Return null for any field not present in the document.

Respond ONLY with valid JSON, no markdown, no explanation:
{
  "calories_kcal": number or null,
  "protein_g": number or null,
  "fat_g": number or null,
  "carbs_g": number or null,
  "fiber_g": number or null,
  "sugar_g": number or null,
  "salt_g": number or null,
  "water_ml": number or null,
  "bmr": number or null,
  "tdee": number or null
}

Notes:
- If you see sodium (mg), convert to salt_g: salt_g = sodium_mg / 400
- If you see water in liters, convert to ml (multiply by 1000)
- If the document is in ${lang}, numbers may use comma as decimal separator
- If you cannot read the document or it contains no nutrition goals, return {"error":"unreadable"}`;

  const isPdf = resolvedType === 'application/pdf';
  const fileBlock = isPdf
    ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data } }
    : { type: 'image', source: { type: 'base64', media_type: resolvedType, data } };

  const content = [
    fileBlock,
    { type: 'text', text: prompt },
  ];

  const text = await callClaude(content, 400, MODEL_INSPECTION);
  const parsed = extractJson(text);
  if (parsed?.error) return null;
  const n = v => {
    const num = Number(v);
    return Number.isFinite(num) && num > 0 ? Math.round(num * 10) / 10 : null;
  };
  return {
    calories_kcal: n(parsed.calories_kcal),
    protein_g:     n(parsed.protein_g),
    fat_g:         n(parsed.fat_g),
    carbs_g:       n(parsed.carbs_g),
    fiber_g:       n(parsed.fiber_g),
    sugar_g:       n(parsed.sugar_g),
    salt_g:        n(parsed.salt_g),
    water_ml:      n(parsed.water_ml),
    bmr:           n(parsed.bmr),
    tdee:          n(parsed.tdee),
  };
}

// Fallback for the food search when the plain-text DB/OFF search comes back
// sparse: translate the query into the app's other languages + a generic
// English category phrase, so "leite condensado" can also match a product
// stored only as "condensed milk", and vice-versa. Cheap/fast model, only
// called on the sparse-results path (see GET /nutrition/search) — never on
// every keystroke.
export async function expandSearchQuery(query, language) {
  if (!hasAnthropicApiKey() || !query) return { terms: [], category: '' };
  const prompt = `A user is searching a food product database. Their search term: "${query}" (typed in ${responseLanguage(language)}).

This term may be a brand name, a generic food name, or a partial word. Respond with ONLY a JSON object, no other text, no markdown:
{"terms": ["the term translated/normalized into up to 6 of: Portuguese, English, German, French, Italian, Spanish — short, 1-4 words each, skip languages where the translation would be identical to another already listed"], "category": "a short generic English phrase for this kind of food/product, e.g. \\"condensed milk\\" or \\"oat flour\\" — empty string if the term is a specific brand name with no clear generic category"}`;

  try {
    const text = await callClaude(prompt, 300, MODEL_INSPECTION);
    const data = extractJson(text);
    return {
      terms: Array.isArray(data.terms) ? data.terms.map(t => String(t || '').trim()).filter(Boolean).slice(0, 6) : [],
      category: typeof data.category === 'string' ? data.category.trim() : '',
    };
  } catch {
    return { terms: [], category: '' };
  }
}

// Last-resort nutritional lookup: when a food is not found in any DB or OFF,
// Claude returns approximate per-100g values from training knowledge.
// Only fires for generic foods — branded products get null (unreliable data).
export async function fetchNutritionalData(query, language) {
  if (!hasAnthropicApiKey() || !query) return null;
  const lang = responseLanguage(language);
  const prompt = `A user is logging food: "${query}" (in ${lang}).

Determine if the query describes a SPECIFIC PORTION/QUANTITY or just a plain food name:
- SPECIFIC PORTION: contains a number or unit word (e.g. "2 fatias de pão", "1 banana", "1 copo de leite", "3 bolachas", "1 colher de sopa de azeite", "half an avocado")
- PLAIN FOOD NAME: no quantity (e.g. "pão de forma", "frango grelhado", "arroz branco")

Rules:
- SPECIFIC PORTION → return nutritional values for THAT EXACT TOTAL AMOUNT. Set "grams" to the realistic weight of that portion.
- PLAIN FOOD NAME → return per-100g values. Set "grams": 100.
- For specific brand products: return null.
- If you have no reliable nutritional data: return null.

Typical portion weights: 1 slice bread/pão=30g, 1 slice cheese/queijo=25g, 1 slice ham/fiambre=20g, 1 egg/ovo=55g, 1 medium banana=120g, 1 apple/maçã=150g, 1 orange/laranja=130g, 1 cup/copo milk=240g, 1 tbsp/colher sopa oil=14g, 1 biscuit/bolacha=10g, 1 yogurt/iogurte=125g.

Return ONLY valid JSON, no markdown:
{"product_name":"name in ${lang}","grams":number,"calories_kcal":number,"protein_g":number,"fat_g":number,"carbs_g":number,"fiber_g":number_or_null,"sugar_g":number_or_null,"salt_g":number_or_null}`;

  try {
    const text = await callClaude(prompt, 180, MODEL_INSPECTION);
    const trimmed = text.trim();
    if (trimmed === 'null' || trimmed === '') return null;
    const data = extractJson(text);
    if (!data || !Number.isFinite(Number(data.calories_kcal))) return null;
    const n = v => Number.isFinite(Number(v)) ? Number(v) : null;
    const grams = n(data.grams) || 100;
    return {
      product_name: String(data.product_name || query).trim(),
      calories_kcal: Math.round(n(data.calories_kcal) * 10) / 10,
      protein_g: n(data.protein_g) != null ? Math.round(n(data.protein_g) * 10) / 10 : null,
      fat_g:     n(data.fat_g)     != null ? Math.round(n(data.fat_g)     * 10) / 10 : null,
      carbs_g:   n(data.carbs_g)   != null ? Math.round(n(data.carbs_g)   * 10) / 10 : null,
      fiber_g:   n(data.fiber_g)   != null ? Math.round(n(data.fiber_g)   * 10) / 10 : null,
      sugar_g:   n(data.sugar_g)   != null ? Math.round(n(data.sugar_g)   * 10) / 10 : null,
      salt_g:    n(data.salt_g)    != null ? Math.round(n(data.salt_g)    * 100) / 100 : null,
      grams,
      source: 'ai',
    };
  } catch {
    return null;
  }
}

function extractJson(text) {
  const jsonMatch = text.match(/\{[\s\S]*\}/);
  if (!jsonMatch) throw new Error('Invalid response format');
  return JSON.parse(jsonMatch[0]);
}

function responseLanguage(language) {
  return ({
    pt: 'Portuguese',
    en: 'English',
    de: 'German',
    fr: 'French',
    it: 'Italian',
    es: 'Spanish',
  })[language] || 'English';
}

// OFF stores tags as 'en:milk', 'en:tree-nuts'. Strip the language prefix and
// dashes so they read naturally inside the prompt.
function humanizeTags(tags) {
  if (!Array.isArray(tags) || tags.length === 0) return null;
  const cleaned = tags
    .map(t => String(t).replace(/^[a-z]{2}:/i, '').replace(/-/g, ' ').trim())
    .filter(Boolean);
  return cleaned.length ? [...new Set(cleaned)].join(', ') : null;
}

function formatOffContext(product, language) {
  const allergens = humanizeTags(product?.allergens_tags);
  const traces = humanizeTags(product?.traces_tags);
  if (!allergens && !traces) return '';

  if (language === 'pt') {
    const lines = ['', 'Dados estruturados do OpenFoodFacts para este produto (use como apoio aos ingredientes acima):'];
    if (allergens) lines.push(`- Alergénios declarados: ${allergens}`);
    if (traces) lines.push(`- Pode conter / traços (contaminação cruzada): ${traces}`);
    return lines.join('\n') + '\n';
  }

  const lines = ['', 'Structured data from OpenFoodFacts for this product (use to support the ingredients above):'];
  if (allergens) lines.push(`- Declared allergens: ${allergens}`);
  if (traces) lines.push(`- May contain / traces (cross-contamination): ${traces}`);
  return lines.join('\n') + '\n';
}

// Scans were silently failing ~10% of the time on transient Anthropic
// errors (overloaded/529, 5xx, network blips) and on the occasional
// malformed-JSON response. One scan = one trial-funnel chance, so
// callers retry here with backoff before giving up.
const RETRYABLE_STATUS = new Set([408, 425, 429, 500, 502, 503, 504, 529]);
const MAX_ATTEMPTS = 3;
const BACKOFF_MS = [600, 1500];

async function callClaude(content, maxTokens = 1024, model = MODEL_ANALYSIS) {
  if (!hasAnthropicApiKey()) {
    throw new Error('ANTHROPIC_API_KEY is not configured');
  }

  let lastErr = null;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    try {
      const response = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-api-key': ANTHROPIC_API_KEY,
          'anthropic-version': '2023-06-01',
        },
        body: JSON.stringify({
          model,
          max_tokens: maxTokens,
          messages: [{ role: 'user', content }],
        }),
      });

      if (!response.ok) {
        const errBody = await response.json().catch(() => ({}));
        const msg = errBody?.error?.message || `Anthropic API error ${response.status}`;
        const retryable = RETRYABLE_STATUS.has(response.status);
        lastErr = new Error(msg);
        lastErr.status = response.status;
        if (!retryable || attempt === MAX_ATTEMPTS - 1) throw lastErr;
        console.warn(`[claude] ${model} ${response.status} ${msg} — retrying (${attempt + 1}/${MAX_ATTEMPTS})`);
        await new Promise(r => setTimeout(r, BACKOFF_MS[attempt]));
        continue;
      }

      const data = await response.json();
      const usage = data.usage || { input_tokens: 0, output_tokens: 0 };
      logApiUsage(model, usage.input_tokens, usage.output_tokens).catch(() => {});
      return data.content?.[0]?.text || '';
    } catch (e) {
      lastErr = e;
      const isNetwork = !e.status && (e.name === 'TypeError' || /fetch|network|ECONN|ETIMEDOUT/i.test(e.message || ''));
      if (!isNetwork || attempt === MAX_ATTEMPTS - 1) throw e;
      console.warn(`[claude] ${model} network error ${e.message} — retrying (${attempt + 1}/${MAX_ATTEMPTS})`);
      await new Promise(r => setTimeout(r, BACKOFF_MS[attempt]));
    }
  }
  throw lastErr || new Error('Anthropic API failed');
}

// Wrapper for callers that expect JSON: retries once if Claude returns a
// malformed response (cuts off, extra prose, bad quote). Separate from the
// HTTP-retry loop above because the response is a 200 — we only know it's
// broken after parse.
//
// Also provides a model-level fallback: if the primary model (Sonnet) fails
// even after HTTP retries + JSON retry — e.g. the specific model is
// overloaded/degraded — we try the cheaper inspection model (Haiku) as a
// last resort. Better to return a slightly less nuanced answer than to
// throw a user-visible error.
async function callClaudeJson(content, maxTokens, model) {
  for (let attempt = 0; attempt < 2; attempt++) {
    const text = await callClaude(content, maxTokens, model);
    try {
      return { text, parsed: extractJson(text) };
    } catch (e) {
      if (attempt === 0) {
        console.warn(`[claude] ${model} malformed JSON — retrying once`);
        continue;
      }
      throw e;
    }
  }
}

async function callClaudeJsonWithFallback(content, maxTokens, model) {
  try {
    return await callClaudeJson(content, maxTokens, model);
  } catch (primaryErr) {
    if (model === MODEL_INSPECTION) throw primaryErr;
    console.warn(`[claude] ${model} failed after retries (${primaryErr.message}) — falling back to ${MODEL_INSPECTION}`);
    try {
      const out = await callClaudeJson(content, maxTokens, MODEL_INSPECTION);
      return { ...out, fallback: true };
    } catch (fallbackErr) {
      console.warn(`[claude] fallback ${MODEL_INSPECTION} also failed: ${fallbackErr.message}`);
      throw primaryErr;
    }
  }
}

function buildImageInspectionPrompt(language) {
  if (language === 'pt') {
    return `Analise a imagem e identifique o produto.

IMPORTANTE: Se a imagem mostrar comida já preparada (prato de comida, refeição servida, comida em prato/tigela), pessoa, animal, paisagem, lugar ou qualquer coisa que NÃO seja um produto embalado/com rótulo para compra — classifique como "invalid".

Primeiro, classifique o tipo de produto:
- "invalid": prato de comida pronta, refeição servida, pessoa, animal, paisagem, screenshot, ou qualquer imagem que não seja de um produto embalado/com rótulo
- "fresh_produce": frutas, vegetais, cogumelos, ervas frescas in natura (sem embalagem industrializada)
- "processed_food": alimentos embalados, industrializados, com lista de ingredientes
- "cosmetic": cosméticos, maquiagem, creme, shampoo, condicionador, perfume, sabonete
- "clothing": roupas, calçados, bolsas, cintos, acessórios de moda
- "supplement": vitaminas, suplementos esportivos, proteínas em pó, remédios
- "cleaning": produtos de limpeza doméstica, detergente, sabão
- "other": qualquer outro produto não listado acima

Depois extraia (apenas se não for "invalid"):
1. Marca, nome do produto e código de barras se visível
2. Para processed_food, cosmetic e supplement: lista de ingredientes/composição se visível
3. Para clothing: composição do material/tecido se visível (ex: 100% couro, 80% algodão)
4. Para fresh_produce: apenas o nome do alimento (ex: "maçã", "banana")

⚠️ REGRA CRÍTICA para ingredients_text:
Copie o texto dos ingredientes EXATAMENTE como aparece no rótulo, incluindo qualquer secção "PODE CONTER", "Pode conter traços de", "MAY CONTAIN", "Contém traços de" ou similar. NÃO misture nem omita essas secções — elas são essenciais para a análise. Exemplo correto: "farinha de trigo, água, sal. PODE CONTER: leite, ovos."

Responda APENAS com JSON válido neste formato:
{
  "product_type": "invalid|fresh_produce|processed_food|cosmetic|clothing|supplement|cleaning|other",
  "product_name": "nome do produto ou null",
  "brand": "marca ou null",
  "barcode": "codigo de barras apenas numeros ou null",
  "lookup_query": "melhor termo curto para busca online ou null",
  "ingredients_visible": true ou false,
  "ingredients_text": "ingredientes extraídos EXATAMENTE como no rótulo, incluindo secção PODE CONTER se presente, ou null",
  "confidence": 0.0
}`;
  }

  return `Analyze the image and identify the product.

IMPORTANT: If the image shows prepared/cooked food (a meal on a plate, served dish, food in a bowl), a person, animal, landscape, place, or anything that is NOT a packaged/labeled product for purchase — classify as "invalid".

First, classify the product type:
- "invalid": prepared meal, cooked food on a plate, person, animal, landscape, screenshot, or any image that is not a packaged/labeled product
- "fresh_produce": fresh fruits, vegetables, mushrooms, herbs (not industrially packaged)
- "processed_food": packaged, processed foods with an ingredient list
- "cosmetic": cosmetics, makeup, cream, shampoo, conditioner, perfume, soap
- "clothing": clothes, shoes, bags, belts, fashion accessories
- "supplement": vitamins, sports supplements, protein powder, medicines
- "cleaning": household cleaning products, detergent, soap
- "other": any other product not listed above

Then extract (only if not "invalid"):
1. Brand, product name, and barcode if visible
2. For processed_food, cosmetic and supplement: ingredient/composition list if visible
3. For clothing: material/fabric composition if visible (e.g. 100% leather, 80% cotton)
4. For fresh_produce: just the food name (e.g. "apple", "banana")

⚠️ CRITICAL RULE for ingredients_text:
Copy the ingredients text EXACTLY as it appears on the label, including any "MAY CONTAIN", "May contain traces of", "PODE CONTER", "Contains traces of" or similar section. Do NOT merge or omit these sections — they are essential for analysis. Correct example: "wheat flour, water, salt. MAY CONTAIN: milk, eggs."

Respond ONLY with valid JSON in this format:
{
  "product_type": "invalid|fresh_produce|processed_food|cosmetic|clothing|supplement|cleaning|other",
  "product_name": "product name or null",
  "brand": "brand or null",
  "barcode": "barcode digits only or null",
  "lookup_query": "best short search term for online lookup or null",
  "ingredients_visible": true or false,
  "ingredients_text": "ingredients EXACTLY as on label, including MAY CONTAIN section if present, or null",
  "confidence": 0.0
}`;
}

function profileDescription(profile, language) {
  const diet = profile?.dietId || 'none';
  const allergies = Array.isArray(profile?.allergyIds) && profile.allergyIds.length > 0
    ? profile.allergyIds.join(', ')
    : language === 'pt' ? 'nenhuma' : 'none';

  return { diet, allergies };
}

const ANIMAL_INGREDIENTS_COSMETICS_PT = `Derivados animais comuns em cosméticos: lanolina (lã), cera de abelha/beeswax, mel, carmim/cochonilha/E120 (inseto), colágeno, queratina, seda/sericina (inseto), glicerina animal, ácido esteárico animal, caseína (leite), elastina, esqualeno de tubarão, retinol animal, placenta animal.`;

const ANIMAL_INGREDIENTS_COSMETICS_EN = `Common animal ingredients in cosmetics: lanolin (wool), beeswax, honey, carmine/cochineal/E120 (insect), collagen, keratin, silk/sericin (insect), animal glycerin, animal stearic acid, casein (milk), elastin, shark squalene, animal retinol, animal placenta.`;

const ANIMAL_MATERIALS_CLOTHING_PT = `Materiais animais em roupas/acessórios: couro/leather (pele bovina), lã/wool (ovelha), seda/silk (bicho-da-seda), plumas/penas/down (aves), pele/fur (animal), caxemira/cashmere (cabra), angora (coelho), alpaca, camelo, lambswool (ovelha jovem).`;

const ANIMAL_MATERIALS_CLOTHING_EN = `Animal materials in clothing/accessories: leather (bovine skin), wool (sheep), silk (silkworm), down/feathers (birds), fur (animal), cashmere (goat), angora (rabbit), alpaca, camel, lambswool (young sheep).`;

function buildEvaluationPrompt(ingredientsText, product, profile, language, source, productType = 'processed_food') {
  const { diet, allergies } = profileDescription(profile, language);
  const productName = [product?.brand, product?.product_name].filter(Boolean).join(' ') || (language === 'pt' ? 'produto desconhecido' : 'unknown product');
  const outputLanguage = responseLanguage(language);

  const isCosmetic = ['cosmetic', 'cleaning', 'supplement'].includes(productType);
  const isClothing = productType === 'clothing';

  if (language === 'pt') {
    let context = '';
    if (isCosmetic) context = `\nEste é um produto não-alimentar (${productType}). Verifique derivados animais na composição.\n${ANIMAL_INGREDIENTS_COSMETICS_PT}`;
    if (isClothing) context = `\nEste é um produto de vestuário/acessório. Verifique materiais de origem animal.\n${ANIMAL_MATERIALS_CLOTHING_PT}`;

    return `Você é um especialista em análise de produtos para diferentes estilos de vida e dietas. O usuário tem o seguinte perfil:
- Dieta/Estilo de vida: ${diet}
- Alergias: ${allergies}
${context}
Produto: ${productName}
Origem: ${source}
Composição/Ingredientes:
${ingredientsText}

⚠️ REGRA CRÍTICA — PODE CONTER / TRAÇOS:
O rótulo pode ter uma seção separada como "Pode conter:", "Pode conter traços de:", "Contém traços de:", "MAY CONTAIN" ou similar. Essa seção refere-se a CONTAMINAÇÃO CRUZADA — NÃO são ingredientes da receita.
- NUNCA considere itens dessa seção para determinar status (SAFE/CAUTION/NOT_SAFE)
- NUNCA inclua esses itens em "concerns" nem em "normalized_ingredients"

Analise e verifique se o produto é adequado para este perfil.

Regras importantes:
- Para dieta "vegan": qualquer ingrediente ou material de origem animal = NOT_SAFE
- Para dieta "vegetarian": carne, peixe, frutos do mar = NOT_SAFE; laticínios e ovos = SAFE
- Para dieta "glutenFree": trigo, centeio, cevada, aveia contaminada = NOT_SAFE
- Para alergias/sensibilidades: o ingrediente, material ou sensibilizante específico = NOT_SAFE
- Se houver ingrediente ambíguo (pode ser animal ou vegetal), use CAUTION

Responda APENAS com JSON válido neste formato exato:
{
  "status": "SAFE" ou "CAUTION" ou "NOT_SAFE",
  "title": "título curto em português (máximo 10 palavras)",
  "explanation": "explicação detalhada em português (2-4 frases)",
  "concerns": ["apenas ingredientes reais da receita que são problemáticos"],
  "cannot_read": false,
  "product_name": "${productName}",
  "ingredients_source": "${source}",
  "normalized_ingredients": []
}`;
  }

  let context = '';
  if (isCosmetic) context = `\nThis is a non-food product (${productType}). Check for animal-derived ingredients.\n${ANIMAL_INGREDIENTS_COSMETICS_EN}`;
  if (isClothing) context = `\nThis is a clothing/accessory product. Check for animal-derived materials.\n${ANIMAL_MATERIALS_CLOTHING_EN}`;

  return `You are an expert in product analysis for different lifestyles and diets. The user has this profile:
- Diet/Lifestyle: ${diet}
- Allergies: ${allergies}
${context}
Product: ${productName}
Source: ${source}
Composition/Ingredients:
${ingredientsText}

⚠️ CRITICAL RULE — MAY CONTAIN / TRACES:
The label may have a separate section like "May contain:", "May contain traces of:", "Contains traces of:", "PUEDE CONTENER", "PEUT CONTENIR" or similar. This section refers to CROSS-CONTAMINATION — these are NOT recipe ingredients.
- NEVER use items from this section to determine status (SAFE/CAUTION/NOT_SAFE)
- NEVER include these items in "concerns" or "normalized_ingredients"

Analyze and verify if the product is suitable for this profile.

Important rules:
- For "vegan" diet: any animal-derived ingredient or material = NOT_SAFE
- For "vegetarian" diet: meat, fish, seafood = NOT_SAFE; dairy and eggs = SAFE
- For "glutenFree" diet: wheat, rye, barley, contaminated oats = NOT_SAFE
- For allergies/sensitivities: the specific allergen ingredient, material, or sensitizer = NOT_SAFE
- If an ingredient is ambiguous (could be animal or plant), use CAUTION

Respond ONLY with valid JSON in this exact format:
{
  "status": "SAFE" or "CAUTION" or "NOT_SAFE",
  "title": "short title in ${outputLanguage} (max 10 words)",
  "explanation": "detailed explanation in ${outputLanguage} (2-4 sentences)",
  "concerns": ["only actual recipe ingredients that are problematic"],
  "cannot_read": false,
  "product_name": "${productName}",
  "ingredients_source": "${source}",
  "normalized_ingredients": []
}`;
}

function stripDataUri(base64) {
  const match = base64.match(/^data:([^;]+);base64,(.+)$/s);
  if (match) return { data: match[2], type: match[1] };
  return { data: base64, type: null };
}

function detectMediaType(base64) {
  if (base64.startsWith('iVBOR')) return 'image/png';
  if (base64.startsWith('/9j/')) return 'image/jpeg';
  if (base64.startsWith('R0lGOD')) return 'image/gif';
  if (base64.startsWith('UklGR')) return 'image/webp';
  return 'image/jpeg';
}

export async function inspectProductImage(imageBase64, language, mediaType = 'image/jpeg') {
  const { data, type } = stripDataUri(imageBase64);
  imageBase64 = data;
  mediaType = type || detectMediaType(imageBase64);
  const content = [
    {
      type: 'image',
      source: {
        type: 'base64',
        media_type: mediaType,
        data: imageBase64,
      },
    },
    {
      type: 'text',
      text: buildImageInspectionPrompt(language),
    },
  ];
  const { parsed } = await callClaudeJson(content, 1024, MODEL_INSPECTION);
  return parsed;
}

function buildNeutralEvaluationPrompt(ingredientsText, product, language, source, productType) {
  const productName = [product?.brand, product?.product_name].filter(Boolean).join(' ') || (language === 'pt' ? 'produto desconhecido' : 'unknown product');
  const isCosmetic = ['cosmetic', 'cleaning', 'supplement'].includes(productType);
  const isClothing = productType === 'clothing';
  const outputLanguage = responseLanguage(language);

  if (language === 'pt') {
    let context = '';
    if (isCosmetic) context = `\nEste é um produto não-alimentar (${productType}).\n${ANIMAL_INGREDIENTS_COSMETICS_PT}\n`;
    if (isClothing) context = `\nEste é um produto de vestuário/acessório.\n${ANIMAL_MATERIALS_CLOTHING_PT}\n`;

    return `Você é um especialista em composição de produtos. Analise os ingredientes abaixo e classifique cada componente por categoria — sem julgamento de perfil alimentar.
${context}
Produto: ${productName}
Origem: ${source}
Composição/Ingredientes:
${ingredientsText}
${formatOffContext(product, 'pt')}
⚠️ REGRA CRÍTICA — PODE CONTER / TRAÇOS:
O rótulo pode ter uma seção separada como "Pode conter:", "Pode conter traços de:", "Contém traços de:", "Fabricado em ambiente que processa:", "MAY CONTAIN", "TRACES OF" ou similar. Essa seção refere-se a CONTAMINAÇÃO CRUZADA durante a fabricação — NÃO são ingredientes da receita.
- NUNCA inclua itens dessa seção em animal_derived, meat_fish, gluten, allergens ou ambiguous
- NUNCA inclua itens dessa seção em normalized_ingredients
- Liste esses itens apenas no campo "traces"

Classifique (apenas ingredientes reais da receita):
- "animal_derived": todos de origem animal (laticínios, ovos, mel, gelatina, cera de abelha, carmim, colágeno, etc.)
- "meat_fish": carnes, aves, peixes e frutos do mar especificamente
- "gluten": fontes de glúten (trigo, centeio, cevada, aveia)
- "allergens": ingredientes/materiais por categoria padrão de alergia ou sensibilidade, incluindo alimentos, cosméticos, higiene e roupas
- "ambiguous": ingredientes que PODEM ser animais mas sem especificação de origem (ex: "lecitina", "glicerina")
- "traces": itens listados na seção "PODE CONTER" / "MAY CONTAIN" do rótulo (contaminação cruzada, não ingredientes)
- "summary": descrição neutra da composição em 2-3 frases (não mencione os traços aqui, eles aparecem separadamente)
- "normalized_ingredients": lista dos ingredientes REAIS da receita em português (traduza e normalize do rótulo original, mantendo nomes técnicos; NÃO inclua itens do PODE CONTER)

Responda APENAS com JSON válido:
{
  "product_name": "${productName}",
  "ingredients_source": "${source}",
  "cannot_read": false,
  "summary": "descrição neutra em português",
  "animal_derived": [],
  "meat_fish": [],
  "gluten": [],
  "traces": [],
  "allergens": {
    "dairy": [],
    "eggs": [],
    "gluten": [],
    "nuts": [],
    "tree_nuts": [],
    "peanuts": [],
    "soy": [],
    "shellfish": [],
    "fish": [],
    "sesame": [],
    "wheat": [],
    "fragrance": [],
    "essential_oils": [],
    "latex": [],
    "nickel": [],
    "lanolin": [],
    "formaldehyde": [],
    "parabens": [],
    "sulfates": [],
    "dyes": [],
    "wool": []
  },
  "ambiguous": [],
  "normalized_ingredients": []
}`;
  }

  let context = '';
  if (isCosmetic) context = `\nThis is a non-food product (${productType}).\n${ANIMAL_INGREDIENTS_COSMETICS_EN}\n`;
  if (isClothing) context = `\nThis is a clothing/accessory product.\n${ANIMAL_MATERIALS_CLOTHING_EN}\n`;

  return `You are an expert in product composition. Analyze the ingredients below and classify each component by category — without any dietary profile judgment.
${context}
Product: ${productName}
Source: ${source}
Composition/Ingredients:
${ingredientsText}
${formatOffContext(product, language)}
⚠️ CRITICAL RULE — MAY CONTAIN / TRACES:
The label may have a separate section like "May contain:", "May contain traces of:", "Contains traces of:", "Manufactured in a facility that also processes:", "PUEDE CONTENER", "PEUT CONTENIR", "KANN SPUREN ENTHALTEN" or similar. This section refers to CROSS-CONTAMINATION during manufacturing — these are NOT recipe ingredients.
- NEVER include items from this section in animal_derived, meat_fish, gluten, allergens or ambiguous
- NEVER include items from this section in normalized_ingredients
- List these items only in the "traces" field

Classify (actual recipe ingredients only):
- "animal_derived": all animal-derived (dairy, eggs, honey, gelatin, beeswax, carmine, collagen, etc.)
- "meat_fish": meats, poultry, fish, and seafood specifically
- "gluten": gluten sources (wheat, rye, barley, oats)
- "allergens": ingredients/materials by standard allergy or sensitivity category, including food, cosmetics, hygiene, and clothing
- "ambiguous": ingredients that MAY be animal-derived without specified origin (e.g. "lecithin", "glycerin")
- "traces": items listed in the "MAY CONTAIN" / "PODE CONTER" section of the label (cross-contamination, not ingredients)
- "summary": neutral description of composition in 2-3 sentences (do not mention traces here, they are handled separately)
- "normalized_ingredients": list of ACTUAL recipe ingredient names in ${outputLanguage} (translated and normalized from the original label, keeping technical names; do NOT include MAY CONTAIN items)

Respond ONLY with valid JSON:
{
  "product_name": "${productName}",
  "ingredients_source": "${source}",
  "cannot_read": false,
  "summary": "neutral description in ${outputLanguage}",
  "animal_derived": [],
  "meat_fish": [],
  "gluten": [],
  "traces": [],
  "allergens": {
    "dairy": [],
    "eggs": [],
    "gluten": [],
    "nuts": [],
    "tree_nuts": [],
    "peanuts": [],
    "soy": [],
    "shellfish": [],
    "fish": [],
    "sesame": [],
    "wheat": [],
    "fragrance": [],
    "essential_oils": [],
    "latex": [],
    "nickel": [],
    "lanolin": [],
    "formaldehyde": [],
    "parabens": [],
    "sulfates": [],
    "dyes": [],
    "wool": []
  },
  "ambiguous": [],
  "traces": [],
  "normalized_ingredients": []
}`;
}

function buildNonFoodKnowledgeNeutralPrompt(product, language, productType) {
  const productName = [product?.brand, product?.product_name].filter(Boolean).join(' ') || (language === 'pt' ? 'produto desconhecido' : 'unknown product');
  const isCosmetic = ['cosmetic', 'cleaning', 'supplement'].includes(productType);
  const isClothing = productType === 'clothing';
  const outputLanguage = responseLanguage(language);

  if (language === 'pt') {
    let context = '';
    if (isCosmetic) context = `\n${ANIMAL_INGREDIENTS_COSMETICS_PT}\n`;
    if (isClothing) context = `\n${ANIMAL_MATERIALS_CLOTHING_PT}\n`;

    return `Você é um especialista com amplo conhecimento de produtos do mercado. A composição não está visível — analise com base no seu conhecimento sobre este produto.
${context}
Produto: ${productName}
Tipo: ${productType}

Classifique os componentes PROVÁVEIS deste produto:
- "animal_derived": derivados animais tipicamente presentes neste tipo de produto
- "meat_fish": sempre vazio para este tipo de produto
- "gluten": vazio, a não ser que haja ingrediente alimentar com glúten
- "allergens": alérgenos/sensibilizantes conhecidos deste produto específico, incluindo alimentos, cosméticos, higiene e roupas
- "ambiguous": componentes sobre os quais há incerteza — prefira aqui em vez de "animal_derived" se não tiver certeza
- "summary": descrição neutra em 2-3 frases
- "normalized_ingredients": prováveis ingredientes/componentes deste produto em português

Responda APENAS com JSON válido:
{
  "product_name": "${productName}",
  "ingredients_source": "knowledge",
  "cannot_read": false,
  "summary": "descrição neutra em português",
  "animal_derived": [],
  "meat_fish": [],
  "gluten": [],
  "allergens": {
    "dairy": [],
    "eggs": [],
    "gluten": [],
    "nuts": [],
    "tree_nuts": [],
    "peanuts": [],
    "soy": [],
    "shellfish": [],
    "fish": [],
    "sesame": [],
    "wheat": [],
    "fragrance": [],
    "essential_oils": [],
    "latex": [],
    "nickel": [],
    "lanolin": [],
    "formaldehyde": [],
    "parabens": [],
    "sulfates": [],
    "dyes": [],
    "wool": []
  },
  "ambiguous": [],
  "normalized_ingredients": []
}`;
  }

  let context = '';
  if (isCosmetic) context = `\n${ANIMAL_INGREDIENTS_COSMETICS_EN}\n`;
  if (isClothing) context = `\n${ANIMAL_MATERIALS_CLOTHING_EN}\n`;

  return `You are an expert with broad knowledge of market products. The composition is not visible — analyze based on your knowledge of this product.
${context}
Product: ${productName}
Type: ${productType}

Classify the LIKELY components of this product:
- "animal_derived": animal-derived ingredients typically present in this type of product
- "meat_fish": always empty for this type of product
- "gluten": empty unless there is a food ingredient with gluten
- "allergens": known allergens/sensitizers in this specific product, including food, cosmetics, hygiene, and clothing
- "ambiguous": components you are uncertain about — prefer this over "animal_derived" when unsure
- "summary": neutral description in 2-3 sentences
- "normalized_ingredients": likely ingredients/components of this product in ${outputLanguage}

Respond ONLY with valid JSON:
{
  "product_name": "${productName}",
  "ingredients_source": "knowledge",
  "cannot_read": false,
  "summary": "neutral description in ${outputLanguage}",
  "animal_derived": [],
  "meat_fish": [],
  "gluten": [],
  "allergens": {
    "dairy": [],
    "eggs": [],
    "gluten": [],
    "nuts": [],
    "tree_nuts": [],
    "peanuts": [],
    "soy": [],
    "shellfish": [],
    "fish": [],
    "sesame": [],
    "wheat": [],
    "fragrance": [],
    "essential_oils": [],
    "latex": [],
    "nickel": [],
    "lanolin": [],
    "formaldehyde": [],
    "parabens": [],
    "sulfates": [],
    "dyes": [],
    "wool": []
  },
  "ambiguous": [],
  "normalized_ingredients": []
}`;
}

export async function analyzeNonFoodByKnowledge(product, language, productType) {
  const { parsed } = await callClaudeJsonWithFallback([
    { type: 'text', text: buildNonFoodKnowledgeNeutralPrompt(product, language, productType) },
  ], 1024, MODEL_ANALYSIS);
  return parsed;
}

function buildFreshProduceNeutralPrompt(product, language) {
  const productName = product?.product_name || (language === 'pt' ? 'alimento in natura' : 'fresh produce');
  const outputLanguage = responseLanguage(language);

  if (language === 'pt') {
    return `Você é um especialista em nutrição. Analise o alimento in natura identificado abaixo.

Alimento: ${productName}

Classifique:
- "animal_derived": vazio para frutas/vegetais/cogumelos (são de origem vegetal por natureza)
- "meat_fish": sempre vazio para alimentos in natura
- "gluten": apenas se for cereal com glúten (trigo, cevada, centeio)
- "allergens": apenas se este alimento for um alérgeno comum (amendoim → peanuts, castanhas → nuts, etc.)
- "ambiguous": geralmente vazio; mencione apenas se houver cobertura de cera comercial com shellac/E904
- "summary": descrição neutra em 1-2 frases
- "normalized_ingredients": nome do alimento em português (ex: ["Maçã Fuji"])

Responda APENAS com JSON válido:
{
  "product_name": "${productName}",
  "ingredients_source": "knowledge",
  "cannot_read": false,
  "summary": "descrição neutra em português",
  "animal_derived": [],
  "meat_fish": [],
  "gluten": [],
  "allergens": {
    "dairy": [],
    "eggs": [],
    "gluten": [],
    "nuts": [],
    "tree_nuts": [],
    "peanuts": [],
    "soy": [],
    "shellfish": [],
    "fish": [],
    "sesame": [],
    "wheat": [],
    "fragrance": [],
    "essential_oils": [],
    "latex": [],
    "nickel": [],
    "lanolin": [],
    "formaldehyde": [],
    "parabens": [],
    "sulfates": [],
    "dyes": [],
    "wool": []
  },
  "ambiguous": [],
  "normalized_ingredients": []
}`;
  }

  return `You are a nutrition expert. Analyze the fresh produce item identified below.

Item: ${productName}

Classify:
- "animal_derived": empty for fruits/vegetables/mushrooms (plant-based by nature)
- "meat_fish": always empty for fresh produce
- "gluten": only if it is a gluten-containing grain (wheat, barley, rye)
- "allergens": only if this specific food is a common allergen (peanuts → peanuts, tree nuts → nuts, etc.); keep non-food sensitivity arrays empty for fresh produce
- "ambiguous": generally empty; mention only if commercial wax coating with shellac/E904 is likely
- "summary": neutral description in 1-2 sentences
- "normalized_ingredients": food item name in ${outputLanguage} (e.g. ["Fuji Apple"])

Respond ONLY with valid JSON:
{
  "product_name": "${productName}",
  "ingredients_source": "knowledge",
  "cannot_read": false,
  "summary": "neutral description in ${outputLanguage}",
  "animal_derived": [],
  "meat_fish": [],
  "gluten": [],
  "allergens": {
    "dairy": [],
    "eggs": [],
    "gluten": [],
    "nuts": [],
    "tree_nuts": [],
    "peanuts": [],
    "soy": [],
    "shellfish": [],
    "fish": [],
    "sesame": [],
    "wheat": [],
    "fragrance": [],
    "essential_oils": [],
    "latex": [],
    "nickel": [],
    "lanolin": [],
    "formaldehyde": [],
    "parabens": [],
    "sulfates": [],
    "dyes": [],
    "wool": []
  },
  "ambiguous": [],
  "normalized_ingredients": []
}`;
}

export async function analyzeFreshProduce(product, language) {
  const { parsed } = await callClaudeJsonWithFallback([
    { type: 'text', text: buildFreshProduceNeutralPrompt(product, language) },
  ], 1024, MODEL_ANALYSIS);
  return parsed;
}

export async function analyzeIngredients(ingredientsText, product, language, source, productType = 'processed_food') {
  const { parsed } = await callClaudeJsonWithFallback([
    {
      type: 'text',
      text: buildNeutralEvaluationPrompt(ingredientsText, product, language, source, productType),
    },
  ], 1024, MODEL_ANALYSIS);
  return parsed;
}

export async function evaluateProductIngredients(ingredientsText, product, profile, language, source, productType = 'processed_food') {
  const { parsed } = await callClaudeJsonWithFallback([
    {
      type: 'text',
      text: buildEvaluationPrompt(ingredientsText, product, profile, language, source, productType),
    },
  ], 1024, MODEL_ANALYSIS);
  return parsed;
}

function buildKnowledgePrompt(product, profile, language) {
  const { diet, allergies } = profileDescription(profile, language);
  const productName = [product?.brand, product?.product_name].filter(Boolean).join(' ') || null;
  const barcode = product?.barcode || null;
  const productType = product?.product_type || 'processed_food';
  const outputLanguage = responseLanguage(language);

  if (language === 'pt') {
    if (productType === 'fresh_produce') {
      return `Você é um especialista em nutrição e estilos de vida.

O usuário tem o seguinte perfil:
- Dieta/Estilo de vida: ${diet}
- Alergias: ${allergies}

Foi fotografado um alimento in natura: ${productName || 'fruta ou vegetal não identificado'}

Alimentos in natura (frutas, vegetais, cogumelos, ervas) são inerentemente de origem vegetal.
- Para dietas vegana, vegetariana, pescatariana e onívora: SEMPRE são SAFE por definição
- Verifique apenas se há alergia específica declarada a este alimento
- Observação: algumas frutas comerciais têm cobertura de cera (carnaúba = vegana; shellac/E904 = não-vegana), mas isso raramente é relevante

Responda APENAS com JSON válido:
{
  "status": "SAFE" ou "NOT_SAFE" (se houver alergia específica),
  "title": "título curto em português (máximo 10 palavras)",
  "explanation": "explicação em português (1-2 frases)",
  "concerns": [],
  "cannot_read": false,
  "knowledge_based": true,
  "product_name": "${productName || 'alimento in natura'}",
  "ingredients_source": "knowledge",
  "normalized_ingredients": ["${productName || 'alimento in natura'}"]
}`;
    }

    const typeContext = productType === 'cosmetic' || productType === 'cleaning'
      ? `\nEste é um produto não-alimentar (${productType}).\n${ANIMAL_INGREDIENTS_COSMETICS_PT}`
      : productType === 'clothing'
        ? `\nEste é um produto de vestuário/acessório.\n${ANIMAL_MATERIALS_CLOTHING_PT}`
        : '';

    return `Você é um especialista com amplo conhecimento de produtos do mercado.

O usuário tem o seguinte perfil:
- Dieta/Estilo de vida: ${diet}
- Alergias: ${allergies}
${typeContext}
Produto identificado na foto: ${productName || 'desconhecido'}${barcode ? ` (código: ${barcode})` : ''}

A composição/ingredientes não estavam visíveis. Use seu conhecimento sobre este produto para determinar se é adequado para este perfil.

Regras:
- Para "vegan": qualquer derivado animal = NOT_SAFE
- Para "vegetarian": carne/peixe = NOT_SAFE
- Para alergias/sensibilidades: ingrediente, material ou sensibilizante específico = NOT_SAFE
- Se incerto sobre a composição do produto, use CAUTION
- Liste os ingredientes típicos conhecidos deste produto em português no campo "normalized_ingredients"

Responda APENAS com JSON válido:
{
  "status": "SAFE" ou "CAUTION" ou "NOT_SAFE",
  "title": "título curto em português (máximo 10 palavras)",
  "explanation": "explicação em português (2-3 frases)",
  "concerns": ["ingrediente ou material preocupante"],
  "cannot_read": false,
  "knowledge_based": true,
  "product_name": "${productName || 'desconhecido'}",
  "ingredients_source": "knowledge",
  "normalized_ingredients": ["ingrediente típico 1", "ingrediente típico 2"]
}`;
  }

  if (productType === 'fresh_produce') {
    return `You are a nutrition and lifestyle expert.

User profile:
- Diet/Lifestyle: ${diet}
- Allergies: ${allergies}

A fresh, unprocessed food was photographed: ${productName || 'unidentified fruit or vegetable'}

Fresh produce (fruits, vegetables, mushrooms, herbs) are inherently plant-based.
- For vegan, vegetarian, pescatarian, and omnivore diets: always SAFE by definition
- Only check if there is a specific declared allergy to this food

Respond ONLY with valid JSON:
{
  "status": "SAFE" or "NOT_SAFE" (only if specific allergy applies),
  "title": "short title in ${outputLanguage} (max 10 words)",
  "explanation": "explanation in ${outputLanguage} (1-2 sentences)",
  "concerns": [],
  "cannot_read": false,
  "knowledge_based": true,
  "product_name": "${productName || 'fresh produce'}",
  "ingredients_source": "knowledge",
  "normalized_ingredients": ["${productName || 'fresh produce'}"]
}`;
  }

  const typeContext = productType === 'cosmetic' || productType === 'cleaning'
    ? `\nThis is a non-food product (${productType}).\n${ANIMAL_INGREDIENTS_COSMETICS_EN}`
    : productType === 'clothing'
      ? `\nThis is a clothing/accessory product.\n${ANIMAL_MATERIALS_CLOTHING_EN}`
      : '';

  return `You are an expert with broad knowledge of market products.

User profile:
- Diet/Lifestyle: ${diet}
- Allergies: ${allergies}
${typeContext}
Product identified in the photo: ${productName || 'unknown'}${barcode ? ` (barcode: ${barcode})` : ''}

The composition/ingredients were not visible. Use your knowledge about this product to determine if it is suitable for this profile.

Rules:
- For "vegan": any animal-derived ingredient or material = NOT_SAFE
- For "vegetarian": meat/fish = NOT_SAFE
- For allergies/sensitivities: the specific allergen ingredient, material, or sensitizer = NOT_SAFE
- If unsure about product composition, use CAUTION
- List typical known ingredients for this product in ${outputLanguage} under "normalized_ingredients"

Respond ONLY with valid JSON:
{
  "status": "SAFE" or "CAUTION" or "NOT_SAFE",
  "title": "short title in ${outputLanguage} (max 10 words)",
  "explanation": "explanation in ${outputLanguage} (2-3 sentences)",
  "concerns": ["concerning ingredient or material"],
  "cannot_read": false,
  "knowledge_based": true,
  "product_name": "${productName || 'unknown'}",
  "ingredients_source": "knowledge",
  "normalized_ingredients": ["typical ingredient 1", "typical ingredient 2"]
}`;
}

export async function analyzeProductByKnowledge(product, profile, language) {
  const { parsed } = await callClaudeJsonWithFallback([
    {
      type: 'text',
      text: buildKnowledgePrompt(product, profile, language),
    },
  ], 1024, MODEL_ANALYSIS);
  return parsed;
}

export function buildInvalidImageResult(language) {
  const messages = {
    pt: {
      title: "Imagem não reconhecida",
      explanation: "Esta imagem não parece ser de um produto com rótulo. Tire uma foto do código de barras, da lista de ingredientes ou da embalagem do produto.",
    },
    en: {
      title: "Image not recognized",
      explanation: "This image does not appear to be a labeled product. Take a photo of the barcode, ingredient list, or product packaging.",
    },
    de: {
      title: "Bild nicht erkannt",
      explanation: "Dieses Bild scheint kein Produkt mit Etikett zu zeigen. Fotografiere den Barcode, die Zutatenliste oder die Produktverpackung.",
    },
    fr: {
      title: "Image non reconnue",
      explanation: "Cette image ne semble pas être un produit avec étiquette. Prenez une photo du code-barres, de la liste des ingrédients ou de l'emballage du produit.",
    },
    it: {
      title: "Immagine non riconosciuta",
      explanation: "Questa immagine non sembra essere un prodotto con etichetta. Scatta una foto del codice a barre, della lista degli ingredienti o della confezione del prodotto.",
    },
    es: {
      title: "Imagen no reconocida",
      explanation: "Esta imagen no parece ser un producto con etiqueta. Toma una foto del código de barras, la lista de ingredientes o el envase del producto.",
    },
  };
  const text = messages[language] || messages.en;

  return {
    status: 'INVALID',
    title: text.title,
    explanation: text.explanation,
    concerns: [],
    cannot_read: true,
    product_name: null,
    ingredients_source: 'invalid',
    normalized_ingredients: [],
  };
}

export function buildMissingIngredientsResult(product, language) {
  const productName = [product?.brand, product?.product_name].filter(Boolean).join(' ');
  const messages = {
    pt: {
      title: 'Ingredientes não encontrados',
      withProduct: 'A imagem não mostrou ingredientes legíveis e não encontramos uma lista confiável para este produto. Tire uma foto da lista de ingredientes para uma análise segura.',
      withoutProduct: 'Não foi possível identificar o produto nem ler ingredientes na imagem. Tire uma foto da frente do produto ou da lista de ingredientes.',
    },
    en: {
      title: 'Ingredients not found',
      withProduct: 'The image did not show readable ingredients and no reliable ingredient list was found for this product. Take a photo of the ingredient list for a safer analysis.',
      withoutProduct: 'The product could not be identified and no ingredients were readable in the image. Take a photo of the product front or ingredient list.',
    },
    de: {
      title: 'Zutaten nicht gefunden',
      withProduct: 'Das Bild zeigte keine lesbaren Zutaten und es wurde keine verlässliche Zutatenliste für dieses Produkt gefunden. Fotografiere die Zutatenliste für eine sicherere Analyse.',
      withoutProduct: 'Das Produkt konnte nicht erkannt werden und im Bild waren keine Zutaten lesbar. Fotografiere die Vorderseite des Produkts oder die Zutatenliste.',
    },
    fr: {
      title: 'Ingrédients introuvables',
      withProduct: 'L’image ne montrait pas d’ingrédients lisibles et aucune liste fiable n’a été trouvée pour ce produit. Prenez une photo de la liste des ingrédients pour une analyse plus sûre.',
      withoutProduct: 'Le produit n’a pas pu être identifié et aucun ingrédient n’était lisible sur l’image. Prenez une photo de la face avant du produit ou de la liste des ingrédients.',
    },
    it: {
      title: 'Ingredienti non trovati',
      withProduct: 'L’immagine non mostrava ingredienti leggibili e non è stata trovata una lista affidabile per questo prodotto. Scatta una foto della lista ingredienti per un’analisi più sicura.',
      withoutProduct: 'Non è stato possibile identificare il prodotto né leggere ingredienti nell’immagine. Scatta una foto del fronte del prodotto o della lista ingredienti.',
    },
    es: {
      title: 'Ingredientes no encontrados',
      withProduct: 'La imagen no mostró ingredientes legibles y no se encontró una lista fiable para este producto. Toma una foto de la lista de ingredientes para un análisis más seguro.',
      withoutProduct: 'No se pudo identificar el producto ni leer ingredientes en la imagen. Toma una foto del frente del producto o de la lista de ingredientes.',
    },
  };
  const text = messages[language] || messages.en;

  return {
    status: 'CAUTION',
    title: productName || text.title,
    explanation: productName ? text.withProduct : text.withoutProduct,
    concerns: [],
    cannot_read: true,
    product_name: productName || null,
    ingredients_source: 'missing',
    normalized_ingredients: [],
  };
}

export async function analyzePlate(imageBase64, language = 'en', profile = null) {
  const lang = responseLanguage(language);
  const { diet } = profileDescription(profile, language);
  const isPt = language === 'pt' || language === 'pt-BR';

  // Plate photos are user-prepared meals — we ASSUME every visible item is
  // compliant with the user's chosen diet. Diet compatibility checks belong
  // to packaged-product scanning (barcode / label photo), not to plate scans.
  // The model is instructed to name ambiguous items with the diet-appropriate
  // variant (e.g. "vegan cheese", "plant-based sausage", "halal chicken").
  const DIET_HINTS = {
    vegan:        { pt: 'É um prato vegan. Nomeia qualquer queijo/leite/iogurte/nata/manteiga/molho/proteína/hambúrguer/salsicha/pastel/carne/atum/frango/ovo visível como a versão vegetal correspondente ("queijo vegan", "hambúrguer de soja", "leite de aveia", "atum vegetal", "iogurte de coco", "molho de soja", etc.). Nunca assumas ovos, lacticínios, mel, peixe ou carne animal — se parece ovo mexido é tofu mexido, se parece leite é bebida vegetal.',
                    en: 'This is a vegan plate. Any visible cheese/milk/yoghurt/cream/butter/sauce/protein/burger/sausage/nugget/meat/tuna/chicken/egg is the plant-based version ("vegan cheese", "soy burger", "oat milk", "vegan tuna", "coconut yoghurt", "soy sauce" etc.). Never assume eggs, dairy, honey, fish or animal meat — if it looks like scrambled eggs it is scrambled tofu, if it looks like milk it is a plant drink.' },
    vegetarian:   { pt: 'É um prato vegetariano. Qualquer proteína "cárnea" visível (hambúrguer, salsicha, pastel, nuggets, "carne moída") é a versão vegetariana. Lacticínios e ovos são reais. Peixe/marisco nunca aparecem — se parece atum é atum vegetal.',
                    en: 'This is a vegetarian plate. Any meat-like protein visible (burger, sausage, nuggets, "ground meat") is the vegetarian version. Dairy and eggs are real. Fish/seafood are never present — if it looks like tuna it is a plant tuna.' },
    pescatarian:  { pt: 'É um prato pescetariano. Carne de mamíferos/aves nunca aparece — se parece frango é um substituto vegetal ou peixe. Peixe, marisco, lacticínios e ovos são reais.',
                    en: 'This is a pescatarian plate. Mammal/poultry meat never appears — if it looks like chicken it is a plant substitute or fish. Fish, shellfish, dairy and eggs are real.' },
    halal:        { pt: 'É um prato halal. Qualquer carne visível é halal (frango halal, borrego halal, bovino halal). Não há porco, presunto, bacon ou álcool — se parece bacon é bacon de peru halal, se parece vinho é sumo/vinagre sem álcool.',
                    en: 'This is a halal plate. Any visible meat is halal (halal chicken, halal lamb, halal beef). No pork, ham, bacon or alcohol — if it looks like bacon it is halal turkey bacon, if it looks like wine it is non-alcoholic juice/vinegar.' },
    kosher:       { pt: 'É um prato kosher. Não há porco nem marisco. Se o prato contém carne, não há lacticínios (e vice-versa) — nomeia queijo/leite visíveis como pareve/vegetal quando o prato tem carne.',
                    en: 'This is a kosher plate. No pork or shellfish. If the plate has meat there is no dairy (and vice versa) — name any visible cheese/milk as pareve/plant-based when meat is present.' },
    gluten_free:  { pt: 'É um prato sem glúten. Qualquer pão, massa, panado, molho ou cerveja visível é a versão sem glúten ("pão sem glúten", "massa de arroz", "panado sem glúten").',
                    en: 'This is a gluten-free plate. Any visible bread, pasta, breading, sauce or beer is the gluten-free version ("gluten-free bread", "rice pasta", "gluten-free breading").' },
    paleo:        { pt: 'É um prato paleo. Não há leguminosas, cereais nem lacticínios processados — se parece arroz é couve-flor, se parece pão é pão de coco/amêndoa.',
                    en: 'This is a paleo plate. No legumes, grains or processed dairy — if it looks like rice it is cauliflower, if it looks like bread it is coconut/almond bread.' },
    keto:         { pt: 'É um prato keto. Se parece pão/massa/arroz/batata é a versão low-carb (pão keto, "massa" de courgette, "arroz" de couve-flor, batata-doce em porção mínima).',
                    en: 'This is a keto plate. If it looks like bread/pasta/rice/potato it is the low-carb version (keto bread, zucchini "pasta", cauliflower "rice", minimal sweet potato).' },
  };

  function dietHint(d) {
    if (!d || d === 'none' || d === 'omnivore' || d === 'onivore') return '';
    const h = DIET_HINTS[d];
    if (!h) return '';
    return isPt ? h.pt : h.en;
  }

  const dietBlock = (() => {
    const h = dietHint(diet);
    if (!h) return '';
    return isPt
      ? `\nContexto do utilizador — dieta: ${diet}.\n${h}\n`
      : `\nUser context — diet: ${diet}.\n${h}\n`;
  })();

  const prompt = `You are a nutrition expert analyzing a photo of a home-served meal or food plate. The user prepared or ordered this meal within their own diet, so every visible item is by definition compatible with that diet — do NOT flag anything as non-compliant.
${dietBlock}
Identify every distinct food item visible. For each item estimate:
- A clear name in ${lang}, using the diet-appropriate qualifier when the item is ambiguous (e.g. "vegan cheese" instead of "cheese" for a vegan user, "halal chicken" for a halal user, "gluten-free pasta" for a gluten-free user).
- Portion size in grams (realistic estimate)
- Nutritional values for that portion, using the values of the diet-appropriate version (e.g. use plant-based cheese macros for "vegan cheese").

Return ONLY valid JSON:
{
  "items": [
    {
      "name": "food name in ${lang}",
      "grams": 150,
      "calories_kcal": 200,
      "protein_g": 10.5,
      "fat_g": 5.2,
      "carbs_g": 20.0,
      "fiber_g": 2.1,
      "sugar_g": 3.0,
      "salt_g": 0.5
    }
  ]
}

Rules:
- Conservative portion estimates (typical serving sizes)
- Round values to 1 decimal place
- If you cannot identify food return {"items": []}
- Include ALL visible food items: sauces, sides, drinks
- Do not include plate, cutlery, or non-food items
- Do NOT return any diet verdict, item_status, item_concern, or compatibility field — plate items are assumed compliant.`;

  // Detect actual image type from base64 magic bytes to avoid Anthropic rejection
  function detectMediaType(b64) {
    const head = b64.slice(0, 12);
    if (head.startsWith('/9j/'))    return 'image/jpeg';
    if (head.startsWith('iVBORw')) return 'image/png';
    if (head.startsWith('UklGR'))  return 'image/webp';
    if (head.startsWith('R0lGOD')) return 'image/gif';
    return 'image/jpeg';
  }
  const mediaType = detectMediaType(imageBase64);

  const content = [
    { type: 'image', source: { type: 'base64', media_type: mediaType, data: imageBase64 } },
    { type: 'text', text: prompt },
  ];

  try {
    const { parsed } = await callClaudeJsonWithFallback(content, 1600, MODEL_ANALYSIS);
    const items = Array.isArray(parsed.items) ? parsed.items : [];
    const total = items.reduce((acc, item) => ({
      calories_kcal: acc.calories_kcal + (Number(item.calories_kcal) || 0),
      protein_g:     acc.protein_g     + (Number(item.protein_g)     || 0),
      fat_g:         acc.fat_g         + (Number(item.fat_g)         || 0),
      carbs_g:       acc.carbs_g       + (Number(item.carbs_g)       || 0),
      fiber_g:       acc.fiber_g       + (Number(item.fiber_g)       || 0),
    }), { calories_kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, fiber_g: 0 });
    Object.keys(total).forEach(k => { total[k] = Math.round(total[k] * 10) / 10; });
    return { items, total };
  } catch {
    return { items: [], total: { calories_kcal: 0, protein_g: 0, fat_g: 0, carbs_g: 0, fiber_g: 0 } };
  }
}
