# NovaQI: análise de usabilidade e redesign UX/UI

> Documento de referência para implementar no Claude Code. Base: repositório `daviwazlawick/veganland`, branch `main` (commit `fbeb8e0`, 28/11/2026), e as gravações de 24 e 25/11.
> Versão visual com mock-ups: https://claude.ai/artifact/2u6Tib1FKEpBqNj3ciLoa4 (não é necessária para seguir este documento).

## 0. Regras para quem implementar

1. **O codebase é dos dois brands.** Tudo deste redesign vale só para o NovaQI (`Brand.id === 'novaqi'`, já usado como `isNovaQI` / `IS_NOVAQI` nas telas). O VeganLand tem de continuar como está. Quando mudar a navegação, crie a nova estrutura de abas para o NovaQI e mantenha a atual para o VeganLand.
2. **Cada fase é um PR (ou branch) separado**, testado em `npm run web:novaqi` e no Expo Go/dev build antes de seguir.
3. **Todo texto novo vai para o i18n** nas 6 línguas: `src/i18n/{pt,en,es,fr,de,it}.js` para telas antigas e `src/v2/strings.js` para telas V2. Nada de texto solto em JSX.
4. **Tokens visuais:** use os das telas V2 (`src/v2/ui.js`, a paleta `C` em `DietPlanScreen.js` e `WorkoutScreen.js`) e `font()` de `src/theme/type.js`. Fundo `#F1F3EF`, card `#FFFFFF`, tinta `#17221B`, texto secundário `#5F6E66`, verde `#16A75A`, verde escuro `#0B7A3F`, floresta `#0E1B14`, âmbar `#E8991C` / fundo âmbar `#FCEFD2`, linhas `rule`. Cantos de 16 a 24 px.
5. **Não quebrar o demo mode / walkthrough** (`src/v2/Walkthrough.js`, `useTourTarget`, `opts.demoMode` em `src/v2/api.js`). Se um alvo do tour mudar de tela, mova o `useTourTarget` junto.
6. **Analytics:** mantenha os `logFunnelEvent` existentes e adicione eventos novos onde indicado.

## 1. Mapa das telas de hoje

Navegação em `src/navigation/AppNavigator.js`: stack nativo com `MainTabs` (bottom tabs) + 20 telas no stack.

**Abas (NovaQI):** Início (`HomeScreen`), Dieta (`v2/DietPlanScreen`), botão central Scan (abre `ScanScreen` em modal), Treino (`v2/WorkoutScreen`), Perfil (`ProfileScreen`).

**Stack:** Scan, Result, ReportProduct, PlateAnalysis, ExerciseLog, Diary e NutritionDashboard (a mesma tela registrada duas vezes), History, EditPersonal, ProfileSetup, NutritionGoals, Paywall, Referral, DeleteAccount, OnboardingV2, Walkthrough. Auth: Welcome, Login, Register, ForgotPassword, Disclaimer.

**Fluxo de entrada:** Welcome → Register → Disclaimer → OnboardingV2 (18 passos + 1 a 7 medidas + resumo + geração e revelação do plano) → WalkthroughV2 (8 passos) → Paywall → Main. São 33 a 39 telas até o paywall.

## 2. Problemas encontrados (ordem de gravidade)

### Alta
1. **A Início não tem prioridade.** Tem 11 pontos de toque: cabeçalho com dias/scans (tooltip), dieta (→ ProfileSetup), card de treino, card de próxima refeição, bloco Escanear, Analisar prato, resumo do dia (→ Diary), Comida, Exercício, Água (modal) e Convite. O scan aparece duas vezes (aba central e bloco grande).
2. **As calorias do dia aparecem em 3 telas e podem discordar.** `HomeScreen` usa `goals` do `NutritionContext` e soma `todayBurned`. `DietPlanScreen` usa `plan.targets` (de `/v2/fitness`) e não soma o exercício. `NutritionDashboardScreen` tem um terceiro painel. O plano só copia as metas quando é gerado (`server/src/fitness.js`, perto da linha 473). Se a pessoa ajusta a meta depois, cada tela mostra um número.
3. **O Diário não tem lugar fixo.** Só se chega pelo resumo da Início ou por "Abrir diário" na Dieta. Está duplicado como `Diary` e `NutritionDashboard`. A água é registrada na Início (modal com 150/250/350/500/750 e "copos") e no Diário (+150/+250/+330/+500), com valores diferentes.
4. **Os mesmos dados se editam em 5 lugares.** São eles: OnboardingV2 em modo edição (refazer plano), `EditPersonalScreen` (836 linhas: nome, bio, foto, corpo, TMB, metas e medidas, tudo junto), `ProfileSetupScreen` (dieta e alergias, versão antiga), `NutritionGoalsScreen` e o peso no Diário. No Perfil, quase todo card leva ao EditPersonal.
5. **O funil até o paywall é longo** (33 a 39 telas). As 7 medidas com fita são o trecho mais pesado.

### Média
6. **Funções sem porta de entrada no NovaQI.** O link para `History` e a lista de pratos recentes só aparecem no layout do VeganLand (`!isNovaQI && historyRows.length > 0` em `HomeScreen.js`). Quem escaneia não reencontra o produto.
7. **Exercício em dois sistemas.** A aba Treino registra séries. O `ExerciseLogScreen` (cardio e calorias) só abre pela Início e pelo Diário, nunca pela aba Treino.
8. **Texto em português fixo no código**, que aparece para quem usa em inglês (o público dos anúncios):
   - `src/screens/HomeScreen.js`: `ml hoje`, `copo`/`copos`, placeholder `Outro (ml)` no modal de água
   - `src/v2/DietPlanScreen.js`: `de {max}` no anel
   - `src/v2/TodayPlanCard.js`: `exercícios`
   - `src/v2/WorkoutScreen.js`: `accessibilityLabel` com `kg série` / `reps série`
9. **Dois visuais convivendo.** As telas V2 usam paleta `C`, Archivo e cantos de 20 a 24 px. As antigas (Diário, Perfil, EditPersonal, Resultado, PlateAnalysis, ExerciseLog) usam `Colors`, `fontWeight` direto, setas de texto `←` e `▼ More`.
10. **Estados vazios e sincronização.** Em `WorkoutScreen`, sem plano aparece só `T.workout.empty`, sem botão (a Dieta tem um). Em `DietPlanScreen`, o "Comi isto" fica salvo só em `AsyncStorage` (`@novaqi_v2_meals_<data>`). Trocar de celular ou apagar o item no Diário deixa a marca errada.
11. **Código morto.** `HIDE_PHOTO_BODY_ANALYSIS = true`, mas `ProfileScreen` ainda navega para `BodyAnalysis` e `EditPersonalScreen` para `VideoAnalysis`, e essas telas já não estão no navigator.

## 3. Nova arquitetura de informação

Princípio: **ver** fica em Hoje e Progresso, **fazer** fica em Plano e no botão +, **configurar** fica em Eu. Cada dado tem um único lugar onde é editado.

### Abas (NovaQI)
| Aba | Pergunta que responde | Conteúdo |
|---|---|---|
| **Hoje** | O que eu faço agora? | Card "próxima ação" pelo horário (refeição do plano ou treino do dia, com "Comi isto" / "Começar treino"); anel único do dia (kcal restantes, proteína, água); linha do tempo do dia com refeições, scans registrados, exercícios e água, com toque para editar/apagar (é o modo "Hoje" do Diário atual) |
| **Plano** | O que a IA montou pra mim? | Seletor segmentado **Dieta \| Treino**. Dieta = cardápio atual. Treino = semana + ficha + modo sessão. Atalho "Registrar cardio". Botão "Ajustar plano" |
| **+ Registrar** (botão central) | Quero anotar algo | Folha inferior (bottom sheet) sobre qualquer aba: **Escanear produto** (destaque, grande), Foto do prato, Buscar comida, Água, Exercício, Peso, Medidas. Linha de água rápida (+250, +500, Outro) |
| **Progresso** | Estou evoluindo? | Períodos Semana/Mês/Personalizado (os modos de período do Diário atual); gráfico de calorias vs. meta; peso e medidas no tempo; treinos, volume e recordes; **Produtos escaneados** (o History atual) e pratos recentes |
| **Eu** | Quem sou e como o app funciona | Cabeçalho (nome, foto, plano de assinatura). Grupo "Você": Meu corpo, Metas e nutrição, Dieta e restrições, Meu plano. Grupo "App": Assinatura, Convide amigos, Idioma/unidades/notificações, Conta e privacidade (termos, privacidade, imprint, sair, excluir conta), Sobre |

### Regras transversais
- **Uma fonte para as metas.** `NutritionContext.goals` é a única fonte de verdade para kcal e macros em todas as telas. `plan.targets` só serve de sugestão inicial. Ao salvar metas em Eu › Metas, perguntar "Atualizar o cardápio também?" (sim = regenerar só a dieta, se a API permitir; não = manter o cardápio).
- **Um componente por conceito:** `DayRing` (anel do dia), `ListRow`, `ScreenHeader` (com voltar por ícone), `BottomSheet`, `WaterPicker` (presets únicos: 150, 250, 330, 500, 750 + Outro).
- **Onboarding em duas camadas.** Até o plano, só o essencial: nome, objetivo, sexo, idade, altura, peso, atividade, dias, local, dieta e alergias (cerca de 12 telas). Experiência, duração da sessão, foco, lesões, refeições, cozinha e medidas ficam com valores padrão e viram "Deixe seu plano mais preciso" em Eu › Meu plano, com lembrete no 3º dia.
- **Tour no app real.** O WalkthroughV2 vira dicas (coach marks) sobre Hoje e o botão +, usando o `useTourTarget` que já existe.

## 4. De → para (telas)

| Tela atual (arquivo) | Na proposta | Mudança |
|---|---|---|
| `screens/HomeScreen.js` | Aba Hoje | De 11 pontos de toque para 3 blocos; atalhos de registro vão para o + |
| `v2/DietPlanScreen.js` | Plano › Dieta | Anel do topo usa `DayRing` com `goals`; "Abrir diário" sai |
| `v2/WorkoutScreen.js` | Plano › Treino | Estado vazio com CTA; atalho cardio |
| `screens/NutritionDashboardScreen.js` (Diary) | Hoje (dia) + Progresso (períodos) | Remover a rota duplicada; extrair lista do dia e gráficos de período |
| `screens/ScanScreen.js`, `ResultScreen.js`, `ReportProductScreen.js` | + › Escanear | Resultado mostra "Salvo em Progresso" |
| `screens/PlateAnalysisScreen.js` | + › Foto do prato | Igual |
| `screens/ExerciseLogScreen.js` | + › Exercício e Plano › Treino | Mesma tela, duas entradas |
| `screens/HistoryScreen.js` | Progresso › Produtos escaneados | Volta a ser acessível |
| `screens/ProfileScreen.js` | Aba Eu | Scroll longo vira menu agrupado |
| `screens/EditPersonalScreen.js` | Eu › editar perfil, Eu › Meu corpo, Eu › Metas | Dividir em 3 telas curtas |
| `screens/ProfileSetupScreen.js` | Eu › Dieta e restrições | Substituir por tela simples (dieta + alergias) |
| `screens/NutritionGoalsScreen.js` | Eu › Metas e nutrição | Unificar |
| `v2/OnboardingV2Screen.js` (`edit: true`) | Eu › Meu plano › Ajustar | Editar só as respostas escolhidas e regenerar |
| `v2/WalkthroughV2.js` | Dicas em Hoje | Fase 3 |
| `ReferralScreen`, `PaywallScreen`, `DeleteAccountScreen` | Eu | Convite sai da Hoje |
| `BodyAnalysis`/`VideoAnalysis` (refs) | — | Remover links mortos |

## 5. Plano de execução

### Fase 1: correções rápidas, sem mudar a navegação (cerca de 1 semana)
Objetivo: corrigir o que já custa usuários. Pode ir para a loja sozinha.

1. **i18n dos textos fixos**
   - `src/screens/HomeScreen.js`: trocar `ml hoje`, `copo`/`copos`, `Outro (ml)` por chaves novas (`nutrition.water_today`, `nutrition.cup`, `nutrition.cups`, `nutrition.water_other_placeholder`) nas 6 línguas em `src/i18n/*.js`.
   - `src/v2/DietPlanScreen.js` (`Ring`): `de {max}` → chave em `src/v2/strings.js` (ex.: `diet.of`), nas 6 línguas.
   - `src/v2/TodayPlanCard.js`: `exercícios` → `home.exercises` em `strings.js`.
   - `src/v2/WorkoutScreen.js`: labels de acessibilidade `kg série N` / `reps série N` → `workout.a11ySetKg` / `workout.a11ySetReps`.
   - Rodar `grep -rnE ">[^<{]*[A-Za-zÀ-ú]{3,}[^<{]*<" src/screens src/v2` e revisar o que sobrar de texto solto nas telas NovaQI.
2. **Histórico de scans acessível no NovaQI**
   - Em `HomeScreen.js`, no ramo NovaQI, adicionar uma linha "Produtos escaneados (N)" abaixo do resumo do dia, que navega para `History` quando `scanHistory.length > 0`. Usar as chaves que já existem: `home.recent_scans`, `home.see_all`.
   - Em `ProfileScreen.js`, adicionar uma linha "Produtos escaneados" que leva a `History`.
3. **Treino vazio com CTA**
   - `src/v2/WorkoutScreen.js`: quando `!workout`, renderizar o mesmo padrão da Dieta (título + botão `T.diet.makePlan` → `navigation.navigate('OnboardingV2', { edit: true })`). `WorkoutScreen` passa a receber `{ navigation }`.
4. **Uma fonte para as metas**
   - `src/v2/DietPlanScreen.js`: usar `goals` do `useNutrition()` como meta (kcal, proteína, carboidrato, gordura), com `plan.targets` apenas como fallback quando `goals` for nulo. Somar `todayBurned` ao restante, como a Início faz, ou mostrar "+X kcal do exercício", igual nas duas telas.
   - Extrair o cálculo "restante = meta − comido + gasto" para `src/utils/dayBalance.js` e usar em `HomeScreen`, `DietPlanScreen` e `NutritionDashboardScreen`.
5. **"Comi isto" persistido no servidor**
   - `server/src/fitness.js`, handler `POST /v2/diet/log-meal`: gravar a chave da refeição do plano em cada entrada (coluna nova `plan_meal_key` via migração `server/src/migrations/047_plan_meal_key.sql`, ou um campo já existente, desde que não quebre o Diário).
   - Garantir que `apiGetDayLog` devolva esse campo.
   - `DietPlanScreen.js`: calcular `done` a partir do log do dia (`log.filter(e => e.plan_meal_key)`) e remover o `AsyncStorage` `@novaqi_v2_meals_*`. Com isso, apagar no Diário também desmarca na Dieta.
6. **Água com os mesmos valores em todo lugar**
   - Criar `src/components/WaterPicker.js` (presets 150/250/330/500/750 + campo Outro, textos no i18n) e usar no modal da Início e no card de água do `NutritionDashboardScreen` (os dois `[150, 250, 330, 500].map`).
7. **Remover código morto**
   - `ProfileScreen.js`: remover o bloco `!HIDE_PHOTO_BODY_ANALYSIS` que navega para `BodyAnalysis`.
   - `EditPersonalScreen.js`: remover o link para `VideoAnalysis`. Manter `computeBodyAnalysis` se ainda alimentar algo visível.

**Aceite da fase 1:** app em EN sem nenhuma palavra em PT nas abas Início, Dieta e Treino; History acessível pela Início e pelo Perfil; a Início e a Dieta mostram o mesmo "restante"; "Comi isto" sobrevive a reinstalar o app; VeganLand igual ao de antes.

### Fase 2: nova navegação (cerca de 2 a 3 semanas)
1. **Abas NovaQI** em `AppNavigator.js`: `Today` (Hoje), `Plan` (Plano), `Add` (botão central +, abre a folha e não navega), `Progress` (Progresso), `Me` (Eu). Ícones Ionicons: `today`, `restaurant`, `add`, `stats-chart`, `person`. Manter `MainTabs` atual para o VeganLand (`if (!isNovaQI)`).
2. **`src/components/AddSheet.js`** (bottom sheet com `Modal` + animação, ou `@gorhom/bottom-sheet` se valer adicionar a dependência): Escanear produto (card escuro grande → `Scan`), Foto do prato (→ `PlateAnalysis`), Buscar comida (→ modal de adicionar comida hoje em `NutritionDashboardScreen` com `openAddFood`; extrair esse modal para `src/components/AddFoodModal.js`), Água (`WaterPicker` inline), Exercício (→ `ExerciseLog`), Peso (extrair o "+kg" do Diário para `src/components/WeightModal.js`), Medidas (→ Eu › Meu corpo). Evento `logFunnelEvent('add_sheet_open')` e `add_sheet_action`.
3. **`src/screens/TodayScreen.js`** (nova, NovaQI): cabeçalho (saudação + sequência de dias), `NextActionCard` (usa `nextMeal` / `sessionForDay` de `v2/usePlan.js`), `DayRing` (componente novo em `src/components/DayRing.js`, usado também na Dieta) e linha do tempo do dia (extrair a lista diária de `NutritionDashboardScreen` para `src/components/DayTimeline.js`, com editar/apagar). Mover os `useTourTarget` (`home.scan`, `home.plate`, `home.pill`, `home.water`) para os novos alvos (sheet e anel) e ajustar `Walkthrough.js`.
4. **`src/v2/PlanScreen.js`**: seletor Dieta | Treino que renderiza `DietPlanScreen` e `WorkoutScreen` como conteúdo (sem `ScrollView` duplicado). Guardar a última escolha. "Ajustar plano" no cabeçalho → `OnboardingV2` `{ edit: true }`. Em Treino, card "Registrar cardio" → `ExerciseLog`.
5. **`src/screens/ProgressScreen.js`** (nova): período Semana/Mês/Personalizado (reaproveitar a lógica de período do `NutritionDashboardScreen`), gráfico de calorias por dia vs. meta, peso e medidas (`weightHistory`, `measurementsHistory` do `NutritionContext`), resumo de treinos (`v2WorkoutState().sessions` e `best`), lista "Produtos escaneados" (reusar `HistoryScreen` como seção ou link) e pratos recentes (`apiGetRecentPlates`).
6. **`src/screens/MeScreen.js`** (nova, substitui `ProfileScreen` no NovaQI): menu agrupado com `ListRow`. Novas telas curtas, divididas a partir de `EditPersonalScreen`:
   - `src/screens/me/EditProfileScreen.js` (nome, foto, bio)
   - `src/screens/me/BodyScreen.js` (sexo, nascimento, altura, peso, atividade, medidas, TMB/GET como informação)
   - `src/screens/me/GoalsScreen.js` (kcal e macros; substitui `NutritionGoalsScreen`; pergunta "Atualizar o cardápio também?")
   - `src/screens/me/DietRestrictionsScreen.js` (dieta + alergias; substitui `ProfileSetupScreen` para usuários existentes)
   - `src/screens/me/PreferencesScreen.js` (idioma, unidades, notificações)
   - `src/screens/me/AccountScreen.js` (termos, privacidade, imprint, sair, excluir conta)
7. **Limpeza:** remover a rota `NutritionDashboard` duplicada (deixar só `Diary` apontando para Progresso › dia, por compatibilidade com notificações em `usePushNotifications.js`); atualizar todos os `navigate('Diary')`, `navigate('EditPersonal')` e `navigate('ProfileSetup')` do NovaQI para os destinos novos; atualizar `linking` se for preciso.
8. **Telas antigas ainda usadas** (Result, PlateAnalysis, ExerciseLog, History): trocar o `←` de texto pelo `ScreenHeader` com `Ionicons chevron-back`.

**Aceite da fase 2:** 5 abas no NovaQI; todo registro acessível pelo + em no máximo 2 toques; nenhuma tela de edição duplicada; VeganLand sem mudanças; tour do demo mode funcionando de ponta a ponta.

### Fase 3: funil e acabamento (cerca de 2 semanas)
1. **Onboarding em duas camadas** (`src/v2/OnboardingV2Screen.js`, `buildSteps`): passos obrigatórios `name, goal, sex, age, height, weight, activity, days, place, diet, allergies, summary`. Os opcionais (`experience, session, focus, injuries, meals, cooking, measureMode` e medidas) ganham padrões sensatos (ex.: `experience: 'some'`, `session_min: 45`, `meals_per_day: 4`, `cooking: 'sometimes'`) e vão para Eu › Meu plano › "Deixe seu plano mais preciso". Conferir no servidor (`server/src/fitness.js`, `REQUIRED` no cliente) que o plano gera sem eles.
2. **Disclaimer** vira caixa de seleção no `RegisterScreen` (guardar o mesmo flag que `DisclaimerScreen` grava hoje). Manter `DisclaimerScreen` para contas antigas sem aceite.
3. **Walkthrough como dicas:** trocar os 8 passos lineares do `WalkthroughV2` por dicas sobre a tela Hoje e o + (scan, foto do prato, comi isto, água), mantendo os eventos de funil por passo e o `completeDemo`.
4. **Lembrete de precisão:** notificação local no 3º dia (`notificationsService`) para completar medidas e preferências.
5. **Design system:** migrar `NutritionDashboardScreen` (o que sobrar), `ResultScreen`, `PlateAnalysisScreen`, `ExerciseLogScreen`, `HistoryScreen`, `PaywallScreen` e `ReferralScreen` para os tokens V2 (centralizar a paleta `C` em `src/v2/ui.js` ou `src/theme/novaqi.js` e importar dali, em vez de redefinir `C` em cada arquivo).
6. **Checagem de i18n:** script `scripts/check-i18n.js` (rodar no CI ou como `npm run lint:i18n`) que falha se aparecer texto literal em `<Text>` nas telas NovaQI, e que confere se todas as chaves existem nas 6 línguas.

**Aceite da fase 3:** no máximo 15 telas entre o fim do cadastro e o paywall; nenhuma tela NovaQI com paleta própria; o script de i18n passa.

## 6. Métricas para medir antes e depois
Usar os eventos que já existem (`logFunnelEvent`, `analyticsService`): % que chega ao paywall, conversão no paywall, % que registra algo no 1º dia, registros por dia ativo e retenção no 7º dia. Medir 2 semanas antes da fase 2 e 2 semanas depois de cada fase.
