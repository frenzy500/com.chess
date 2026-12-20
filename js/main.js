/* DOM Element Caching, Global Event Wiring, Bootstrap & CommonJS Exports */
'use strict';

function cacheDom() {
  dom.sidebar = document.getElementById('sidebar');
  dom.gameBox = document.getElementById('game-box');
  dom.boardShell = document.getElementById('board-shell');
  dom.board = document.getElementById('board');
  dom.boardArrows = document.getElementById('board-arrows');
  dom.dragGhost = document.getElementById('drag-ghost');
  dom.promoBackdrop = document.getElementById('promotion-backdrop');
  dom.promoMenu = document.getElementById('promotion-menu');

  dom.mobileVariantPill = document.getElementById('mobile-variant-pill');
  dom.mobileVariantUse = document.getElementById('mobile-variant-pill-use');
  dom.mobileVariantLabel = document.getElementById('mobile-variant-pill-label');
  dom.mobileSoundBtn = document.getElementById('mobile-sound-btn');
  dom.mobileSoundOn = document.getElementById('mobile-sound-on');
  dom.mobileSoundOff = document.getElementById('mobile-sound-off');
  dom.mobileModeBadge = document.getElementById('mobile-mode-badge');

  dom.mobileStatusStrip = document.getElementById('mobile-status-strip');
  dom.mobileStatusText = document.getElementById('mobile-status-text');
  dom.mobileCancelPremoveBtn = document.getElementById('mobile-cancel-premove-btn');
  dom.mobileChatPill = document.getElementById('mobile-chat-pill');
  dom.mobileChatPillBadge = document.getElementById('mobile-chat-pill-badge');
  dom.mobileDrawBanner = document.getElementById('mobile-draw-banner');
  dom.mobAcceptDrawBtn = document.getElementById('mob-accept-draw-btn');
  dom.mobDeclineDrawBtn = document.getElementById('mob-decline-draw-btn');
  dom.mobPrevBtn = document.getElementById('mob-prev-btn');
  dom.mobNextBtn = document.getElementById('mob-next-btn');
  dom.mobFlipBtn = document.getElementById('mob-flip-btn');
  dom.mobLocalActions = document.getElementById('mob-local-actions');
  dom.mobResetBtn = document.getElementById('mob-reset-btn');
  dom.mobPlayFriendBtn = document.getElementById('mob-play-friend-btn');
  dom.mobWaitingActions = document.getElementById('mob-waiting-actions');
  dom.mobShareLinkBtn = document.getElementById('mob-share-link-btn');
  dom.mobCopyLinkBtn = document.getElementById('mob-copy-link-btn');
  dom.mobCancelWaitBtn = document.getElementById('mob-cancel-wait-btn');
  dom.mobJoiningActions = document.getElementById('mob-joining-actions');
  dom.mobCancelJoinBtn = document.getElementById('mob-cancel-join-btn');
  dom.mobSetupActions = document.getElementById('mob-setup-actions');
  dom.mobSetupBackBtn = document.getElementById('mob-setup-back-btn');
  dom.mobOnlineActions = document.getElementById('mob-online-actions');
  dom.mobDrawBtn = document.getElementById('mob-draw-btn');
  dom.mobResignBtn = document.getElementById('mob-resign-btn');
  dom.mobRematchBtn = document.getElementById('mob-rematch-btn');

  dom.mobileTabs = document.getElementById('mobile-tabs');
  dom.mobileChatTabBtn = document.getElementById('mobile-chat-tab-btn');
  dom.mobileChatBadge = document.getElementById('mobile-chat-badge');
  dom.mobileVariantPanel = document.getElementById('mobile-variant-panel');
  dom.mobileVariantsHint = document.getElementById('mobile-variants-hint');
  dom.mobileVariantGrid = document.getElementById('mobile-variant-grid');
  dom.variantTooltip = document.getElementById('variant-tooltip');

  dom.topSwatch = document.getElementById('top-color-swatch');
  dom.topName = document.getElementById('top-player-name');
  dom.topElo = document.getElementById('top-player-elo');
  dom.topTurn = document.getElementById('top-turn-pill');
  dom.topCapturedRow = document.getElementById('top-captured-row');
  dom.topCaptured = document.getElementById('top-captured');
  dom.topMaterial = document.getElementById('top-material');
  dom.topPocket = document.getElementById('top-pocket');
  dom.topCoachCard = document.getElementById('top-coach-card');
  dom.topCoachImg = document.getElementById('top-coach-img');
  dom.topCoachName = document.getElementById('top-coach-name');
  dom.topCoachBubble = document.getElementById('top-coach-bubble');
  dom.topClock = document.getElementById('top-clock');

  dom.bottomSwatch = document.getElementById('bottom-color-swatch');
  dom.bottomName = document.getElementById('bottom-player-name');
  dom.bottomElo = document.getElementById('bottom-player-elo');
  dom.bottomTurn = document.getElementById('bottom-turn-pill');
  dom.bottomCapturedRow = document.getElementById('bottom-captured-row');
  dom.bottomCaptured = document.getElementById('bottom-captured');
  dom.bottomMaterial = document.getElementById('bottom-material');
  dom.bottomPocket = document.getElementById('bottom-pocket');
  dom.bottomCoachCard = document.getElementById('bottom-coach-card');
  dom.bottomCoachImg = document.getElementById('bottom-coach-img');
  dom.bottomCoachName = document.getElementById('bottom-coach-name');
  dom.bottomCoachBubble = document.getElementById('bottom-coach-bubble');
  dom.bottomClock = document.getElementById('bottom-clock');

  dom.soundToggleBtn = document.getElementById('sound-toggle-btn');
  dom.soundOnIcon = document.getElementById('sound-on-icon');
  dom.soundOffIcon = document.getElementById('sound-off-icon');
  dom.modeBadge = document.getElementById('mode-badge');

  dom.nameInput = document.getElementById('player-name-input');
  dom.eloPreview = document.getElementById('elo-preview');

  dom.gameIdle = document.getElementById('game-idle');
  dom.gameSetup = document.getElementById('game-setup');
  dom.gameWaiting = document.getElementById('game-waiting');
  dom.gameConnected = document.getElementById('game-connected');
  dom.gameFeedback = document.getElementById('game-feedback');

  dom.openSetupBtn = document.getElementById('open-setup-btn');
  dom.setupBackBtn = document.getElementById('setup-back-btn');
  dom.setupVariantGrid = document.getElementById('setup-variant-grid');
  dom.presetRow = document.getElementById('preset-row');
  dom.slidersGroup = document.getElementById('sliders-group');
  dom.minutesLabel = document.getElementById('setup-minutes-label');
  dom.minutesSlider = document.getElementById('setup-minutes-slider');
  dom.incrementLabel = document.getElementById('setup-increment-label');
  dom.incrementSlider = document.getElementById('setup-increment-slider');
  dom.sideButtons = document.getElementById('side-buttons');
  dom.createGameBtn = document.getElementById('create-game-btn');

  dom.joinForm = document.getElementById('join-game-form');
  dom.joinInput = document.getElementById('join-code-input');
  dom.pasteCodeBtn = document.getElementById('paste-code-btn');
  dom.joinBtn = document.getElementById('join-game-btn');

  dom.brandHomeBtn = document.getElementById('brand-home-btn');
  dom.desktopHomeBtn = document.getElementById('desktop-home-btn');
  dom.mobileBrandHomeBtn = document.getElementById('mobile-brand-home-btn');
  dom.mobileHomeBtn = document.getElementById('mobile-home-btn');
  dom.mobLeaveBtn = document.getElementById('mob-leave-btn');
  dom.cancelJoinBtn = document.getElementById('cancel-join-btn');
  dom.customPositionBtn = document.getElementById('custom-position-btn');
  dom.mobCustomPositionBtn = document.getElementById('mob-custom-position-btn');

  dom.gameEditor = document.getElementById('game-editor');
  dom.editorBackBtn = document.getElementById('editor-back-btn');
  dom.editorError = document.getElementById('editor-error');
  dom.editorPalette = document.getElementById('editor-palette');
  dom.editorEraseTool = document.getElementById('editor-erase-tool');
  dom.editorTurnWhite = document.getElementById('editor-turn-white');
  dom.editorTurnBlack = document.getElementById('editor-turn-black');
  dom.editorVariantChips = document.getElementById('editor-variant-chips');
  dom.editorQuantumGroup = document.getElementById('editor-quantum-group');
  dom.editorPocketsSection = document.getElementById('editor-pockets-section');
  dom.editorWhitePocket = document.getElementById('editor-white-pocket');
  dom.editorBlackPocket = document.getElementById('editor-black-pocket');
  dom.editorCastlingWk = document.getElementById('editor-castling-wk');
  dom.editorCastlingWq = document.getElementById('editor-castling-wq');
  dom.editorCastlingBk = document.getElementById('editor-castling-bk');
  dom.editorCastlingBq = document.getElementById('editor-castling-bq');
  dom.editorClearBtn = document.getElementById('editor-clear-btn');
  dom.editorResetBtn = document.getElementById('editor-reset-btn');
  dom.editorPlayLocalBtn = document.getElementById('editor-play-local-btn');
  dom.editorPlayOnlineBtn = document.getElementById('editor-play-online-btn');

  dom.waitingSummary = document.getElementById('waiting-summary');
  dom.codeDisplay = document.getElementById('game-code-display');
  dom.copyCodeBtn = document.getElementById('copy-code-btn');
  dom.shareLinkBtn = document.getElementById('share-link-btn');
  dom.copyLinkBtn = document.getElementById('copy-link-btn');
  dom.cancelGameBtn = document.getElementById('cancel-game-btn');

  dom.activeGameCode = document.getElementById('active-game-code');
  dom.activeVariantTag = document.getElementById('active-variant-tag');
  dom.activeTimeTag = document.getElementById('active-time-tag');
  dom.leaveGameBtn = document.getElementById('leave-game-btn');

  dom.statusBanner = document.getElementById('status-banner');
  dom.premoveCancelBar = document.getElementById('premove-cancel-bar');
  dom.premoveCountLabel = document.getElementById('premove-count-label');
  dom.cancelPremoveBtn = document.getElementById('cancel-premove-btn');
  dom.drawOfferBanner = document.getElementById('draw-offer-banner');
  dom.acceptDrawBtn = document.getElementById('accept-draw-btn');
  dom.declineDrawBtn = document.getElementById('decline-draw-btn');

  dom.copyPgnBtn = document.getElementById('copy-pgn-btn');
  dom.moveList = document.getElementById('move-list');
  dom.navFirstBtn = document.getElementById('nav-first-btn');
  dom.navPrevBtn = document.getElementById('nav-prev-btn');
  dom.navNextBtn = document.getElementById('nav-next-btn');
  dom.navLastBtn = document.getElementById('nav-last-btn');

  dom.desktopSidebarTabs = document.getElementById('desktop-sidebar-tabs');
  dom.desktopTabMoves = document.getElementById('desktop-tab-moves');
  dom.desktopTabChat = document.getElementById('desktop-tab-chat');
  dom.desktopChatBadge = document.getElementById('desktop-chat-badge');
  dom.movesSection = document.getElementById('moves-section');
  dom.chatSection = document.getElementById('chat-section');
  dom.chatStatusPill = document.getElementById('chat-status-pill');
  dom.chatMessages = document.getElementById('chat-messages');
  dom.chatEmojiPicker = document.getElementById('chat-emoji-picker');
  dom.chatStatusNote = document.getElementById('chat-status-note');
  dom.chatForm = document.getElementById('chat-form');
  dom.chatEmojiBtn = document.getElementById('chat-emoji-btn');
  dom.chatTextInput = document.getElementById('chat-text-input');
  dom.chatSendBtn = document.getElementById('chat-send-btn');
  dom.leaveConfirmBackdrop = document.getElementById('leave-confirm-backdrop');
  dom.leaveConfirmModal = document.getElementById('leave-confirm-modal');
  dom.leaveConfirmStayBtn = document.getElementById('leave-confirm-stay-btn');
  dom.leaveConfirmYesBtn = document.getElementById('leave-confirm-yes-btn');

  dom.localVariantBar = document.getElementById('local-variant-bar');
  dom.localControls = document.getElementById('local-controls');
  dom.onlineControls = document.getElementById('online-controls');
  dom.resetLocalBtn = document.getElementById('reset-local-btn');
  dom.flipBoardBtn = document.getElementById('flip-board-btn');
  dom.drawBtn = document.getElementById('draw-btn');
  dom.resignBtn = document.getElementById('resign-btn');
  dom.rematchBtn = document.getElementById('rematch-btn');

  dom.secretPickBar = document.getElementById('secret-pick-bar');
  dom.secretPickText = document.getElementById('secret-pick-text');
  dom.secretRandomBtn = document.getElementById('secret-random-btn');
  dom.secretConfirmBtn = document.getElementById('secret-confirm-btn');

  dom.teleportVfxLayer = document.getElementById('teleport-vfx-layer');
  dom.teleportHud = document.getElementById('teleport-hud');
  dom.teleportSides = document.getElementById('teleport-sides');
  dom.teleportEventBanner = document.getElementById('teleport-event-banner');
  dom.teleportPickBar = document.getElementById('teleport-pick-bar');
  dom.teleportPickText = document.getElementById('teleport-pick-text');
  dom.teleportRandomBtn = document.getElementById('teleport-random-btn');
  dom.teleportConfirmBtn = document.getElementById('teleport-confirm-btn');
  dom.teleportChoiceBackdrop = document.getElementById('teleport-choice-backdrop');
  dom.teleportChoiceMenu = document.getElementById('teleport-choice-menu');

  dom.rewindVfxLayer = document.getElementById('rewind-vfx-layer');
  dom.rewindHud = document.getElementById('rewind-hud');
  dom.rewindSides = document.getElementById('rewind-sides');
  dom.rewindDangerToggle = document.getElementById('rewind-danger-toggle');
  dom.rewindEventBanner = document.getElementById('rewind-event-banner');

  dom.trapdoorVfxLayer = document.getElementById('trapdoor-vfx-layer');
  dom.trapdoorHud = document.getElementById('trapdoor-hud');
  dom.trapdoorCountdownBadge = document.getElementById('trapdoor-countdown-badge');
  dom.trapdoorProgressFill = document.getElementById('trapdoor-progress-fill');
  dom.trapdoorSides = document.getElementById('trapdoor-sides');
  dom.trapdoorEventBanner = document.getElementById('trapdoor-event-banner');

  dom.reviewBadgeLayer = document.getElementById('review-badge-layer');

  dom.diceBar = document.getElementById('dice-bar');
  dom.diceAutoRollToggle = document.getElementById('dice-autoroll-toggle');
  dom.diceFeltWell = document.getElementById('dice-felt-well');
  dom.diceRollBtn = document.getElementById('dice-roll-btn');
  dom.dieCard1 = document.getElementById('die-card-1');
  dom.dieSvg1 = document.getElementById('die-svg-1');
  dom.diePieceImg1 = document.getElementById('die-piece-img-1');
  dom.dieLabel1 = document.getElementById('die-label-1');
  dom.dieCard2 = document.getElementById('die-card-2');
  dom.dieSvg2 = document.getElementById('die-svg-2');
  dom.diePieceImg2 = document.getElementById('die-piece-img-2');
  dom.dieLabel2 = document.getElementById('die-label-2');
  dom.diceDoublesBadge = document.getElementById('dice-doubles-badge');
  dom.diceCastleBadge = document.getElementById('dice-castle-badge');
  dom.diceSkipBadge = document.getElementById('dice-skip-badge');
  dom.dicePromptText = document.getElementById('dice-prompt-text');
  dom.diceSkipBtn = document.getElementById('dice-skip-btn');

  dom.schrodingerBar = document.getElementById('schrodinger-bar');
  dom.schrodingerSides = document.getElementById('schrodinger-sides');

  dom.laserVfxLayer = document.getElementById('laser-vfx-layer');
  dom.coachLaserOverlay = document.getElementById('coach-laser-overlay');
  dom.laserHud = document.getElementById('laser-hud');
  dom.laserPhaseBadge = document.getElementById('laser-phase-badge');
  dom.laserSides = document.getElementById('laser-sides');
  dom.laserEventBanner = document.getElementById('laser-event-banner');

  dom.premovePrivacyOverlay = document.getElementById('premove-privacy-overlay');
  dom.premovePrivacyTitle = document.getElementById('premove-privacy-title');
  dom.premoveRevealBtn = document.getElementById('premove-reveal-btn');
  dom.premoveActionBar = document.getElementById('premove-action-bar');
  dom.premoveActionText = document.getElementById('premove-action-text');
  dom.premovePassTurnBtn = document.getElementById('premove-pass-turn-btn');
  dom.premoveHandoffBtn = document.getElementById('premove-handoff-btn');

  dom.openBotSetupBtn = document.getElementById('open-bot-setup-btn');
  dom.openAnalysisBtn = document.getElementById('open-analysis-btn');
  dom.openPgnImportBtn = document.getElementById('open-pgn-import-btn');

  dom.evalBarWrap = document.getElementById('eval-bar-wrap');
  dom.evalBarWhite = document.getElementById('eval-bar-white');
  dom.evalBarScoreTop = document.getElementById('eval-bar-score-top');
  dom.evalBarScoreBottom = document.getElementById('eval-bar-score-bottom');

  dom.analysisPanel = document.getElementById('analysis-panel');
  dom.analysisScorePill = document.getElementById('analysis-score-pill');
  dom.analysisEngineBadge = document.getElementById('analysis-engine-badge');
  dom.analysisDepthBadge = document.getElementById('analysis-depth-badge');
  dom.analysisArrowsToggle = document.getElementById('analysis-arrows-toggle');
  dom.analysisCloseBtn = document.getElementById('analysis-close-btn');
  dom.analysisBranchBar = document.getElementById('analysis-branch-bar');
  dom.analysisBranchLabel = document.getElementById('analysis-branch-label');
  dom.analysisBranchPromoteBtn = document.getElementById('analysis-branch-promote-btn');
  dom.analysisBranchBackBtn = document.getElementById('analysis-branch-back-btn');
  dom.analysisReviewCard = document.getElementById('analysis-review-card');
  dom.analysisLines = document.getElementById('analysis-lines');
  dom.analysisAccuracyRow = document.getElementById('analysis-accuracy-row');
  dom.analysisWhiteAcc = document.getElementById('analysis-white-acc');
  dom.analysisBlackAcc = document.getElementById('analysis-black-acc');
  dom.analysisGraph = document.getElementById('analysis-graph');
  dom.analysisReviewBtn = document.getElementById('analysis-review-btn');
  dom.analysisImportBtn = document.getElementById('analysis-import-btn');
  dom.analysisToggleBtn = document.getElementById('analysis-toggle-btn');
  dom.movesImportBtn = document.getElementById('moves-import-btn');

  dom.pgnImportBackdrop = document.getElementById('pgn-import-backdrop');
  dom.pgnImportModal = document.getElementById('pgn-import-modal');
  dom.pgnImportVariant = document.getElementById('pgn-import-variant');
  dom.pgnImportText = document.getElementById('pgn-import-text');
  dom.pgnImportError = document.getElementById('pgn-import-error');
  dom.pgnCopyFenBtn = document.getElementById('pgn-copy-fen-btn');
  dom.pgnImportCancelBtn = document.getElementById('pgn-import-cancel-btn');
  dom.pgnImportLoadBtn = document.getElementById('pgn-import-load-btn');

  dom.gameBotSetup = document.getElementById('game-bot-setup');
  dom.botSetupBackBtn = document.getElementById('bot-setup-back-btn');
  dom.botVariantGrid = document.getElementById('bot-variant-grid');
  dom.botEloValue = document.getElementById('bot-elo-value');
  dom.botEloTierBadge = document.getElementById('bot-elo-tier-badge');
  dom.botEloSlider = document.getElementById('bot-elo-slider');
  dom.botEloPresets = document.getElementById('bot-elo-presets');
  dom.botSideButtons = document.getElementById('bot-side-buttons');
  dom.startBotGameBtn = document.getElementById('start-bot-game-btn');

  dom.gameBotActive = document.getElementById('game-bot-active');
  dom.botActiveEngine = document.getElementById('bot-active-engine');
  dom.botActiveVariantTag = document.getElementById('bot-active-variant-tag');
  dom.botActiveEloTag = document.getElementById('bot-active-elo-tag');
  dom.botLeaveBtn = document.getElementById('bot-leave-btn');
  dom.botLiveEloSlider = document.getElementById('bot-live-elo-slider');
  dom.botLiveTier = document.getElementById('bot-live-tier');
  dom.botControls = document.getElementById('bot-controls');
  dom.botResignBtn = document.getElementById('bot-resign-btn');
  dom.botFlipBtn = document.getElementById('bot-flip-btn');
  dom.botRematchBtn = document.getElementById('bot-rematch-btn');

  dom.mobPlayBotBtn = document.getElementById('mob-play-bot-btn');
  dom.mobBotActions = document.getElementById('mob-bot-actions');
  dom.mobBotResignBtn = document.getElementById('mob-bot-resign-btn');
  dom.mobBotRematchBtn = document.getElementById('mob-bot-rematch-btn');
  dom.mobBotLeaveBtn = document.getElementById('mob-bot-leave-btn');
  dom.editorPlayBotBtn = document.getElementById('editor-play-bot-btn');
}

function initUI() {
  cacheDom();

  // Restore saved preferences (name, theme, sound, dice auto-roll)
  try {
    const savedName = localStorage.getItem('chess_display_name');
    if (savedName) dom.nameInput.value = savedName.slice(0, 18);
    const savedTheme = localStorage.getItem('chess_board_theme');
    if (savedTheme) applyBoardTheme(savedTheme);
    const savedSound = localStorage.getItem('chess_sound_enabled');
    if (savedSound === '0') soundEnabled = false;
    const savedAutoRoll = localStorage.getItem('chess_dice_autoroll');
    if (savedAutoRoll === '1') diceAutoRollEnabled = true;
    const savedBotElo = localStorage.getItem('chess_bot_elo');
    if (savedBotElo) botConfig.elo = clampBotElo(Number(savedBotElo));
  } catch (_) {}
  if (dom.diceAutoRollToggle) {
    dom.diceAutoRollToggle.checked = diceAutoRollEnabled;
  }

  syncMyNameFromInput();
  updateSoundToggleUI();
  bindVariantTooltipEvents();
  syncSetupPanelUI();

  // Board & pocket pointer + right-click contextmenu handlers
  dom.board.addEventListener('pointerdown', handleBoardPointerDown);
  dom.boardShell.addEventListener('contextmenu', (e) => e.preventDefault());
  if (dom.topPocket) dom.topPocket.addEventListener('contextmenu', (e) => e.preventDefault());
  if (dom.bottomPocket) dom.bottomPocket.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('pointermove', handleGlobalPointerMove);
  window.addEventListener('pointerup', handleGlobalPointerUp);
  window.addEventListener('pointercancel', handleGlobalPointerUp);

  dom.promoBackdrop.addEventListener('click', () => {
    closePromotionPicker();
    renderAll();
  });

  dom.promoBackdrop.addEventListener('pointerdown', (e) => {
    if (e.button === 2) {
      e.preventDefault();
      closePromotionPicker();
      premoveQueue = [];
      clearSelection();
      renderAll();
    }
  });

  if (dom.teleportChoiceBackdrop) {
    dom.teleportChoiceBackdrop.addEventListener('click', () => {
      if (typeof closeTeleportChoicePicker === 'function') closeTeleportChoicePicker();
      renderAll();
    });
    dom.teleportChoiceBackdrop.addEventListener('pointerdown', (e) => {
      if (e.button === 2) {
        e.preventDefault();
        if (typeof closeTeleportChoicePicker === 'function') closeTeleportChoicePicker();
        clearSelection();
        renderAll();
      }
    });
  }

  // Keyboard Arrow Keys for Move History Replay (< / >) & Escape to cancel selection/premoves
  window.addEventListener('keydown', (e) => {
    if (
      e.key === 'Escape' &&
      dom.leaveConfirmBackdrop &&
      !dom.leaveConfirmBackdrop.classList.contains('hidden')
    ) {
      e.preventDefault();
      closeLeaveConfirmModal();
      return;
    }

    if (e.key === 'Escape' && chatPickerOpen) {
      e.preventDefault();
      closeChatEmojiPicker();
      return;
    }

    const tag = e.target?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA') return;

    if (e.key === 'Escape') {
      e.preventDefault();
      hideVariantTooltip();
      if (pendingTeleportChoice && typeof closeTeleportChoicePicker === 'function') {
        closeTeleportChoicePicker();
        renderAll();
      } else if (pendingPromotion) {
        closePromotionPicker();
        renderAll();
      } else if (
        premoveQueue.length > 0 ||
        premoveOriginSq ||
        premovePocketType ||
        selectedSq ||
        selectedPocketType ||
        drag.active
      ) {
        premoveQueue = [];
        cancelActiveDrag();
        clearSelection();
        renderAll();
      }
      return;
    }

    if (e.key === 'ArrowLeft') {
      e.preventDefault();
      stepHistoryTo(viewPly - 1);
    } else if (e.key === 'ArrowRight') {
      e.preventDefault();
      stepHistoryTo(viewPly + 1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      stepHistoryTo(0);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      stepHistoryTo(gameState.moveHistory.length);
    }
  });

  // Theme & Sound Header Controls
  for (const dot of document.querySelectorAll('.theme-dot')) {
    dot.addEventListener('click', () => applyBoardTheme(dot.dataset.theme));
  }

  dom.soundToggleBtn.addEventListener('click', toggleSoundSetting);
  if (dom.mobileSoundBtn) {
    dom.mobileSoundBtn.addEventListener('click', toggleSoundSetting);
  }

  // Mobile Segmented Tabs, Desktop Tabs, Chat Controls & Variant Pill
  if (dom.mobileTabs) {
    dom.mobileTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('.mobile-tab-btn');
      if (!btn) return;
      const tab = btn.dataset.tab;
      setMobileTab(tab);
      if (tab === 'variants' || tab === 'chat') {
        scrollElementIntoViewOnMobile(dom.sidebar, 'start');
      }
    });
  }

  if (dom.desktopTabMoves) {
    dom.desktopTabMoves.addEventListener('click', () => setDesktopTab('moves'));
  }
  if (dom.desktopTabChat) {
    dom.desktopTabChat.addEventListener('click', () => setDesktopTab('chat'));
  }
  if (dom.mobileChatPill) {
    dom.mobileChatPill.addEventListener('click', () => {
      setMobileTab('chat');
      scrollElementIntoViewOnMobile(dom.sidebar, 'start');
    });
  }

  if (dom.mobileVariantPill) {
    dom.mobileVariantPill.addEventListener('click', () => {
      setMobileTab('variants');
      scrollElementIntoViewOnMobile(dom.sidebar, 'start');
    });
  }

  if (dom.mobileVariantGrid) {
    dom.mobileVariantGrid.addEventListener('click', (e) => {
      const infoDot = e.target?.closest ? e.target.closest('.variant-info-dot') : null;
      if (infoDot) {
        e.stopPropagation();
        togglePinnedVariantTooltip(infoDot);
        return;
      }
      if (net.mode === 'online' || net.mode === 'bot' || net.mode === 'waiting' || net.mode === 'joining') return;
      const btn = e.target?.closest ? e.target.closest('.variant-btn') : null;
      if (!btn) return;
      const v = btn.dataset.variant;
      if (!v || !Object.prototype.hasOwnProperty.call(VARIANT_DEFS, v)) return;
      hideVariantTooltip();
      if (net.mode === 'bot_setup') {
        botConfig.variant = v;
        botConfig.customState = null;
        if (gameState.moveHistory.length === 0) {
          clearBoardTransientUI();
          gameState = createInitialState(v);
          viewPly = 0;
        }
        syncBotSetupPanelUI();
        renderAll();
        setMobileTab('play');
        return;
      }
      setupConfig.variant = v;
      setupConfig.customState = null;
      if (net.mode === 'setup') {
        if (gameState.moveHistory.length === 0) {
          clearBoardTransientUI();
          if (typeof clearGameReviewData === 'function') clearGameReviewData();
          if (typeof analysisState !== 'undefined') {
            analysisState.lastAnalyzedKey = '';
            analysisState.expectedContinuation = null;
          }
          gameState = createInitialState(v);
          viewPly = 0;
        }
        syncSetupPanelUI();
        renderAll();
        setMobileTab('play');
      } else {
        clearBoardTransientUI();
        if (typeof clearGameReviewData === 'function') clearGameReviewData();
        if (typeof analysisState !== 'undefined') {
          analysisState.lastAnalyzedKey = '';
          analysisState.expectedContinuation = null;
        }
        if (typeof resetLaserRuntimeForNewMatch === 'function') resetLaserRuntimeForNewMatch();
        gameState = createInitialState(v);
        viewPly = 0;
        syncSetupPanelUI();
        renderAll();
        if (typeof preEvaluateLaserPositionIfNeeded === 'function') preEvaluateLaserPositionIfNeeded(gameState);
        setMobileTab('play');
        scrollBoardIntoViewOnMobile();
      }
    });
  }

  // Temporary Display Name (+ live 0 / -67 Elo update!)
  dom.nameInput.addEventListener('input', () => {
    syncMyNameFromInput();
    renderPlayerBars();
    if (net.mode === 'online') {
      if (net.role === 'host') broadcastHostState();
      else sendPacket(net.conn, { type: 'name_update', name: net.myName });
    }
  });

  // Open / Configure Match Setup Panel
  dom.openSetupBtn.addEventListener('click', () => {
    setGameFeedback('');
    net.mode = 'setup';
    setMobileTab('play');
    syncSetupPanelUI();
    renderAll();
    scrollElementIntoViewOnMobile(dom.gameBox, 'start');
  });

  const exitSetupToLocal = () => {
    net.mode = 'local';
    setGameFeedback('');
    if (
      gameState.moveHistory.length === 0 &&
      setupConfig.variant &&
      gameState.variant !== setupConfig.variant &&
      !setupConfig.customState
    ) {
      clearBoardTransientUI();
      gameState = createInitialState(setupConfig.variant);
      viewPly = 0;
    }
    renderAll();
  };

  dom.setupBackBtn.addEventListener('click', exitSetupToLocal);

  if (dom.openBotSetupBtn) {
    dom.openBotSetupBtn.addEventListener('click', () => {
      setMobileTab('play');
      openBotSetupPanel(false);
      scrollElementIntoViewOnMobile(dom.gameBox, 'start');
    });
  }
  if (dom.mobPlayBotBtn) {
    dom.mobPlayBotBtn.addEventListener('click', () => {
      setMobileTab('play');
      openBotSetupPanel(false);
      scrollElementIntoViewOnMobile(dom.gameBox, 'start');
    });
  }
  if (dom.botSetupBackBtn) {
    dom.botSetupBackBtn.addEventListener('click', exitSetupToLocal);
  }
  if (dom.botVariantGrid) {
    dom.botVariantGrid.addEventListener('click', (e) => {
      const btn = e.target?.closest ? e.target.closest('.variant-btn') : null;
      if (!btn) return;
      const v = btn.dataset.variant;
      if (v && Object.prototype.hasOwnProperty.call(VARIANT_DEFS, v)) {
        botConfig.variant = v;
        if (gameState.moveHistory.length === 0 && !botConfig.customState) {
          clearBoardTransientUI();
          gameState = createInitialState(v);
          viewPly = 0;
        }
        syncBotSetupPanelUI();
        renderAll();
      }
    });
  }
  if (dom.botEloSlider) {
    dom.botEloSlider.addEventListener('input', () => {
      botConfig.elo = clampBotElo(dom.botEloSlider.value);
      try {
        localStorage.setItem('chess_bot_elo', String(botConfig.elo));
      } catch (_) {}
      syncBotSetupPanelUI();
    });
  }
  if (dom.botEloPresets) {
    dom.botEloPresets.addEventListener('click', (e) => {
      const chip = e.target?.closest ? e.target.closest('.bot-elo-preset') : null;
      if (!chip) return;
      botConfig.elo = clampBotElo(chip.dataset.elo);
      try {
        localStorage.setItem('chess_bot_elo', String(botConfig.elo));
      } catch (_) {}
      syncBotSetupPanelUI();
    });
  }
  if (dom.botSideButtons) {
    dom.botSideButtons.addEventListener('click', (e) => {
      const btn = e.target?.closest ? e.target.closest('.side-btn') : null;
      if (!btn) return;
      botConfig.sidePref = btn.dataset.side || 'w';
      syncBotSetupPanelUI();
    });
  }
  if (dom.startBotGameBtn) {
    dom.startBotGameBtn.addEventListener('click', () => startBotMatch(false));
  }
  if (dom.botLiveEloSlider) {
    dom.botLiveEloSlider.addEventListener('input', () => {
      setBotLiveElo(dom.botLiveEloSlider.value);
    });
  }
  if (dom.botResignBtn) {
    dom.botResignBtn.addEventListener('click', handleBotResign);
  }
  if (dom.mobBotResignBtn) {
    dom.mobBotResignBtn.addEventListener('click', handleBotResign);
  }
  if (dom.botRematchBtn) {
    dom.botRematchBtn.addEventListener('click', () => startBotMatch(true));
  }
  if (dom.mobBotRematchBtn) {
    dom.mobBotRematchBtn.addEventListener('click', () => startBotMatch(true));
  }
  if (dom.botLeaveBtn) {
    dom.botLeaveBtn.addEventListener('click', () => goHome(true));
  }
  if (dom.mobBotLeaveBtn) {
    dom.mobBotLeaveBtn.addEventListener('click', () => goHome(true));
  }
  if (dom.botFlipBtn) {
    dom.botFlipBtn.addEventListener('click', () => {
      boardFlipped = !boardFlipped;
      positionPromotionMenu();
      if (typeof positionTeleportChoiceMenu === 'function') positionTeleportChoiceMenu();
      renderAll();
    });
  }

  if (dom.setupVariantGrid) {
    dom.setupVariantGrid.addEventListener('click', (e) => {
      const infoDot = e.target?.closest ? e.target.closest('.variant-info-dot') : null;
      if (infoDot) {
        e.stopPropagation();
        togglePinnedVariantTooltip(infoDot);
        return;
      }
      const btn = e.target?.closest ? e.target.closest('.variant-btn') : null;
      if (!btn) return;
      const v = btn.dataset.variant;
      if (v && Object.prototype.hasOwnProperty.call(VARIANT_DEFS, v)) {
        hideVariantTooltip();
        setupConfig.variant = v;
        if (gameState.moveHistory.length === 0 && !setupConfig.customState) {
          clearBoardTransientUI();
          gameState = createInitialState(v);
          viewPly = 0;
        }
        syncSetupPanelUI();
        renderAll();
      }
    });
  }

  if (dom.localVariantBar) {
    dom.localVariantBar.addEventListener('click', (e) => {
      const infoDot = e.target?.closest ? e.target.closest('.variant-info-dot') : null;
      if (infoDot) {
        e.stopPropagation();
        togglePinnedVariantTooltip(infoDot);
        return;
      }
      if (net.mode !== 'local' && net.mode !== 'setup') return;
      const btn = e.target?.closest ? e.target.closest('.local-variant-btn') : null;
      if (!btn) return;
      const v = btn.dataset.variant;
      if (!v || !Object.prototype.hasOwnProperty.call(VARIANT_DEFS, v)) return;
      hideVariantTooltip();
      net.mode = 'local';
      setupConfig.variant = v;
      setupConfig.customState = null;
      clearBoardTransientUI();
      if (typeof clearGameReviewData === 'function') clearGameReviewData();
      if (typeof analysisState !== 'undefined') {
        analysisState.lastAnalyzedKey = '';
        analysisState.expectedContinuation = null;
      }
      if (typeof resetLaserRuntimeForNewMatch === 'function') resetLaserRuntimeForNewMatch();
      gameState = createInitialState(v);
      viewPly = 0;
      syncSetupPanelUI();
      renderAll();
      if (typeof preEvaluateLaserPositionIfNeeded === 'function') preEvaluateLaserPositionIfNeeded(gameState);
    });
  }

  dom.presetRow.addEventListener('click', (e) => {
    const chip = e.target.closest('.preset-chip');
    if (!chip) return;
    if (chip.dataset.unlimited === '1') {
      setupConfig.timed = false;
    } else {
      setupConfig.timed = true;
      setupConfig.minutes = Math.min(60, Math.max(1, Number(chip.dataset.min) || 10));
      setupConfig.incrementSec = Math.min(60, Math.max(0, Number(chip.dataset.inc) || 0));
    }
    syncSetupPanelUI();
  });

  dom.minutesSlider.addEventListener('input', () => {
    setupConfig.timed = true;
    setupConfig.minutes = Math.min(60, Math.max(1, Number(dom.minutesSlider.value) || 10));
    syncSetupPanelUI();
  });

  dom.incrementSlider.addEventListener('input', () => {
    setupConfig.timed = true;
    setupConfig.incrementSec = Math.min(60, Math.max(0, Number(dom.incrementSlider.value) || 0));
    syncSetupPanelUI();
  });

  dom.sideButtons.addEventListener('click', (e) => {
    const btn = e.target.closest('.side-btn');
    if (!btn) return;
    setupConfig.sidePref = btn.dataset.side || 'w';
    syncSetupPanelUI();
  });

  dom.createGameBtn.addEventListener('click', () => createGameRoom(0));

  // Join Game Form
  dom.joinInput.addEventListener('input', () => {
    dom.joinInput.value = extractCleanGameCode(dom.joinInput.value);
  });

  dom.joinInput.addEventListener('paste', (e) => {
    const pasted = e.clipboardData?.getData('text') || '';
    if (pasted) {
      e.preventDefault();
      dom.joinInput.value = extractCleanGameCode(pasted);
    }
  });

  dom.joinForm.addEventListener('submit', (e) => {
    e.preventDefault();
    joinGameRoom(dom.joinInput.value);
  });

  if (dom.pasteCodeBtn) {
    dom.pasteCodeBtn.addEventListener('click', async () => {
      if (net.mode === 'joining') return;
      try {
        if (!navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
          dom.joinInput.focus();
          setGameFeedback('Long-press the code box to paste your invite code.');
          return;
        }
        const raw = await navigator.clipboard.readText();
        const clean = extractCleanGameCode(raw);
        if (clean) {
          dom.joinInput.value = clean;
          setGameFeedback('');
          if (clean.length === 5) {
            joinGameRoom(clean);
          } else {
            dom.joinInput.focus();
          }
        } else {
          setGameFeedback('Clipboard did not contain a 5-character game code.');
        }
      } catch (_) {
        dom.joinInput.focus();
        setGameFeedback('Tap and hold the code box to paste.');
      }
    });
  }

  dom.copyCodeBtn.addEventListener('click', () => {
    if (net.roomCode) copyTextWithFeedback(net.roomCode, dom.copyCodeBtn, 'Copy');
  });

  if (dom.shareLinkBtn) {
    dom.shareLinkBtn.addEventListener('click', () => {
      shareCurrentInviteLink(dom.copyLinkBtn, 'Copy Invite Link');
    });
  }

  dom.copyLinkBtn.addEventListener('click', () => {
    copyCurrentInviteLink(dom.copyLinkBtn, 'Copy Invite Link');
  });

  if (dom.mobShareLinkBtn) {
    dom.mobShareLinkBtn.addEventListener('click', () => {
      shareCurrentInviteLink(dom.mobCopyLinkBtn, 'Copy');
    });
  }
  if (dom.mobCopyLinkBtn) {
    dom.mobCopyLinkBtn.addEventListener('click', () => {
      const defaultLbl =
        typeof navigator !== 'undefined' && typeof navigator.share === 'function' ? 'Copy' : 'Copy Link';
      copyCurrentInviteLink(dom.mobCopyLinkBtn, defaultLbl);
    });
  }
  if (dom.mobCancelWaitBtn) {
    dom.mobCancelWaitBtn.addEventListener('click', () => goHome(true));
  }
  if (dom.mobCancelJoinBtn) {
    dom.mobCancelJoinBtn.addEventListener('click', cancelJoin);
  }
  if (dom.mobSetupBackBtn) {
    dom.mobSetupBackBtn.addEventListener('click', () => {
      if (net.mode === 'editor') {
        closeBoardEditor();
      } else {
        exitSetupToLocal();
        scrollBoardIntoViewOnMobile();
      }
    });
  }

  dom.cancelGameBtn.addEventListener('click', () => {
    goHome(true);
  });

  dom.leaveGameBtn.addEventListener('click', () => {
    goHome();
  });

  if (dom.brandHomeBtn) dom.brandHomeBtn.addEventListener('click', () => goHome());
  if (dom.desktopHomeBtn) dom.desktopHomeBtn.addEventListener('click', () => goHome());
  if (dom.mobileBrandHomeBtn) dom.mobileBrandHomeBtn.addEventListener('click', () => goHome());
  if (dom.mobileHomeBtn) dom.mobileHomeBtn.addEventListener('click', () => goHome());
  if (dom.mobLeaveBtn) dom.mobLeaveBtn.addEventListener('click', () => goHome());
  if (dom.cancelJoinBtn) dom.cancelJoinBtn.addEventListener('click', cancelJoin);

  if (dom.customPositionBtn) dom.customPositionBtn.addEventListener('click', openBoardEditor);
  if (dom.mobCustomPositionBtn) dom.mobCustomPositionBtn.addEventListener('click', openBoardEditor);
  if (dom.editorBackBtn) dom.editorBackBtn.addEventListener('click', closeBoardEditor);

  if (dom.editorTurnWhite) {
    dom.editorTurnWhite.addEventListener('click', () => {
      editorState.turn = 'w';
      syncEditorPanelUI();
    });
  }
  if (dom.editorTurnBlack) {
    dom.editorTurnBlack.addEventListener('click', () => {
      editorState.turn = 'b';
      syncEditorPanelUI();
    });
  }

  if (dom.editorVariantChips) {
    dom.editorVariantChips.addEventListener('click', (e) => {
      const chip = e.target.closest('.editor-chip');
      if (!chip) return;
      editorState.variant = chip.dataset.variant || 'standard';
      syncEditorPanelUI();
      renderAll();
    });
  }

  if (dom.editorPalette) {
    dom.editorPalette.addEventListener('click', (e) => {
      const btn = e.target.closest('.palette-piece-btn');
      if (!btn) return;
      const piece = btn.dataset.piece;
      editorState.selectedTool = editorState.selectedTool === piece ? null : piece;
      syncEditorPanelUI();
    });
  }

  if (dom.editorEraseTool) {
    dom.editorEraseTool.addEventListener('click', () => {
      editorState.selectedTool = editorState.selectedTool === 'erase' ? null : 'erase';
      syncEditorPanelUI();
    });
  }

  if (dom.editorCastlingWk) {
    dom.editorCastlingWk.addEventListener('change', () => {
      editorState.castling.wK = dom.editorCastlingWk.checked;
    });
  }
  if (dom.editorCastlingWq) {
    dom.editorCastlingWq.addEventListener('change', () => {
      editorState.castling.wQ = dom.editorCastlingWq.checked;
    });
  }
  if (dom.editorCastlingBk) {
    dom.editorCastlingBk.addEventListener('change', () => {
      editorState.castling.bK = dom.editorCastlingBk.checked;
    });
  }
  if (dom.editorCastlingBq) {
    dom.editorCastlingBq.addEventListener('change', () => {
      editorState.castling.bQ = dom.editorCastlingBq.checked;
    });
  }

  if (dom.editorClearBtn) {
    dom.editorClearBtn.addEventListener('click', () => {
      editorState.board = Array.from({ length: 8 }, () => Array(8).fill(null));
      editorState.castling = { wK: false, wQ: false, bK: false, bQ: false };
      editorState.pockets = { w: [], b: [] };
      editorSelectedSq = null;
      editorState.validationError = null;
      if (dom.editorError) dom.editorError.classList.add('hidden');
      syncEditorPanelUI();
      renderBoard();
    });
  }

  if (dom.editorResetBtn) {
    dom.editorResetBtn.addEventListener('click', () => {
      editorState.board = cloneBoard(
        editorState.variant === 'schrodinger' ? SCHRODINGER_INITIAL_BOARD : INITIAL_BOARD
      );
      editorState.turn = 'w';
      editorState.castling = { wK: true, wQ: true, bK: true, bQ: true };
      editorState.pockets = { w: [], b: [] };
      editorSelectedSq = null;
      editorState.validationError = null;
      if (dom.editorError) dom.editorError.classList.add('hidden');
      syncEditorPanelUI();
      renderBoard();
    });
  }

  if (dom.editorPlayLocalBtn) {
    dom.editorPlayLocalBtn.addEventListener('click', startLocalGameFromEditor);
  }
  if (dom.editorPlayBotBtn) {
    dom.editorPlayBotBtn.addEventListener('click', startBotGameFromEditor);
  }
  if (dom.editorPlayOnlineBtn) {
    dom.editorPlayOnlineBtn.addEventListener('click', startOnlineGameFromEditor);
  }

  initEditorPaletteIcons();

  // Replay Navigation Buttons + PGN Copy
  dom.navFirstBtn.addEventListener('click', () => stepHistoryTo(0));
  dom.navPrevBtn.addEventListener('click', () => stepHistoryTo(viewPly - 1));
  dom.navNextBtn.addEventListener('click', () => stepHistoryTo(viewPly + 1));
  dom.navLastBtn.addEventListener('click', () => stepHistoryTo(gameState.moveHistory.length));
  if (dom.mobPrevBtn) dom.mobPrevBtn.addEventListener('click', () => stepHistoryTo(viewPly - 1));
  if (dom.mobNextBtn) dom.mobNextBtn.addEventListener('click', () => stepHistoryTo(viewPly + 1));

  dom.copyPgnBtn.addEventListener('click', () => {
    copyTextWithFeedback(buildPGNString(), dom.copyPgnBtn, 'Copy PGN');
  });

  if (dom.cancelPremoveBtn) {
    dom.cancelPremoveBtn.addEventListener('click', () => {
      cancelAllPremoves();
    });
  }
  if (dom.mobileCancelPremoveBtn) {
    dom.mobileCancelPremoveBtn.addEventListener('click', () => {
      cancelAllPremoves();
    });
  }

  // Footer & Mobile Dock Action Controls
  const resetLocalBoard = () => {
    if (net.mode === 'online') return;
    clearBoardTransientUI();
    if (typeof clearGameReviewData === 'function') clearGameReviewData();
    if (typeof analysisState !== 'undefined') analysisState.lastAnalyzedKey = '';
    if (typeof resetLaserRuntimeForNewMatch === 'function') resetLaserRuntimeForNewMatch();
    if (setupConfig.customState) {
      gameState = createCustomState(setupConfig.customState);
    } else {
      const currentVariant = gameState.variant || setupConfig.variant || 'standard';
      gameState = createInitialState(currentVariant);
    }
    viewPly = 0;
    renderAll();
    if (typeof preEvaluateLaserPositionIfNeeded === 'function') preEvaluateLaserPositionIfNeeded(gameState);
  };

  const toggleBoardFlip = () => {
    boardFlipped = !boardFlipped;
    positionPromotionMenu();
    if (typeof positionTeleportChoiceMenu === 'function') positionTeleportChoiceMenu();
    renderAll();
  };

  dom.resetLocalBtn.addEventListener('click', resetLocalBoard);
  if (dom.mobResetBtn) dom.mobResetBtn.addEventListener('click', resetLocalBoard);

  dom.flipBoardBtn.addEventListener('click', toggleBoardFlip);
  if (dom.mobFlipBtn) dom.mobFlipBtn.addEventListener('click', toggleBoardFlip);

  if (dom.mobPlayFriendBtn) {
    dom.mobPlayFriendBtn.addEventListener('click', () => {
      if (net.mode === 'online' || net.mode === 'joining') return;
      setMobileTab('play');
      if (net.mode === 'local') {
        setGameFeedback('');
        net.mode = 'setup';
        syncSetupPanelUI();
        renderAll();
      }
      scrollElementIntoViewOnMobile(dom.gameBox, 'start');
    });
  }

  dom.drawBtn.addEventListener('click', handleOfferDrawClick);
  dom.acceptDrawBtn.addEventListener('click', handleAcceptDraw);
  dom.declineDrawBtn.addEventListener('click', handleDeclineDraw);
  dom.resignBtn.addEventListener('click', handleResignClick);
  dom.rematchBtn.addEventListener('click', handleRematchClick);

  if (dom.mobDrawBtn) dom.mobDrawBtn.addEventListener('click', handleOfferDrawClick);
  if (dom.mobAcceptDrawBtn) dom.mobAcceptDrawBtn.addEventListener('click', handleAcceptDraw);
  if (dom.mobDeclineDrawBtn) dom.mobDeclineDrawBtn.addEventListener('click', handleDeclineDraw);
  if (dom.mobResignBtn) dom.mobResignBtn.addEventListener('click', handleResignClick);
  if (dom.mobRematchBtn) dom.mobRematchBtn.addEventListener('click', handleRematchClick);

  if (dom.secretRandomBtn) {
    dom.secretRandomBtn.addEventListener('click', () => {
      if (gameState.status !== 'secret_pick') return;
      const pickColor =
        net.mode === 'online' || net.mode === 'bot'
          ? net.myColor
          : !gameState.secretQueens?.w?.picked
            ? 'w'
            : 'b';
      const pawns = [];
      for (let r = 0; r < BOARD_SIZE; r++) {
        for (let c = 0; c < BOARD_SIZE; c++) {
          if (gameState.board[r]?.[c] === pickColor + 'p') {
            pawns.push({ r, c });
          }
        }
      }
      if (pawns.length === 0) return;
      const chosen = pawns[Math.floor(Math.random() * pawns.length)];
      secretPickSq = chosen;
      secretPickCol = chosen.c;
      if (dom.secretConfirmBtn) dom.secretConfirmBtn.disabled = false;
      renderBoard();
    });
  }

  if (dom.secretConfirmBtn) {
    dom.secretConfirmBtn.addEventListener('click', () => {
      if (secretPickSq === null && secretPickCol === null) return;
      if (gameState.status !== 'secret_pick') return;
      const chosenCol = secretPickSq ? secretPickSq.c : secretPickCol;
      const chosenRow = secretPickSq ? secretPickSq.r : null;

      if (net.mode === 'bot') {
        assignSecretQueen(gameState, net.myColor, chosenCol, chosenRow);
        secretPickSq = null;
        secretPickCol = null;
        if (!gameState.secretQueens[botRuntime.botColor]?.picked) {
          assignSecretQueen(
            gameState,
            botRuntime.botColor,
            pickBotSecretQueenCol(gameState, botRuntime.botColor)
          );
        }
        if (gameState.secretQueens.w.picked && gameState.secretQueens.b.picked) {
          gameState.status = 'playing';
          playSound('gameStart');
        }
        renderAll();
        scheduleBotActionIfNeeded();
      } else if (net.mode === 'online') {
        if (net.role === 'host') {
          assignSecretQueen(gameState, net.myColor, chosenCol, chosenRow);
          secretPickSq = null;
          secretPickCol = null;
          if (gameState.secretQueens.w.picked && gameState.secretQueens.b.picked) {
            gameState.status = 'playing';
            clockState.running = clockState.timed;
            clockState.lastSyncPerf = getNowPerf();
            playSound('gameStart');
          }
          broadcastHostState();
          renderAll();
        } else if (net.role === 'guest') {
          sendPacket(net.conn, { type: 'secret_pick', col: chosenCol, row: chosenRow });
          if (gameState.secretQueens && gameState.secretQueens[net.myColor]) {
            gameState.secretQueens[net.myColor].picked = true;
            gameState.secretQueens[net.myColor].sq = {
              r: chosenRow !== null ? chosenRow : net.myColor === 'w' ? 6 : 1,
              c: chosenCol
            };
          }
          secretPickSq = null;
          secretPickCol = null;
          renderAll();
        }
      } else {
        const whitePicked = Boolean(gameState.secretQueens?.w?.picked);
        if (!whitePicked) {
          assignSecretQueen(gameState, 'w', chosenCol, chosenRow);
          secretPickSq = null;
          secretPickCol = null;
          if (gameState.secretQueens?.b?.picked) {
            gameState.status = 'playing';
            playSound('gameStart');
          }
          renderAll();
        } else {
          assignSecretQueen(gameState, 'b', chosenCol, chosenRow);
          secretPickSq = null;
          secretPickCol = null;
          gameState.status = 'playing';
          playSound('gameStart');
          renderAll();
        }
      }
    });
  }

  if (dom.teleportRandomBtn) {
    dom.teleportRandomBtn.addEventListener('click', () => {
      if (gameState.status !== 'teleport_pick') return;
      teleportPickSq = {
        r: Math.floor(Math.random() * 8),
        c: Math.floor(Math.random() * 8)
      };
      if (dom.teleportConfirmBtn) dom.teleportConfirmBtn.disabled = false;
      renderAll();
    });
  }

  if (dom.teleportConfirmBtn) {
    dom.teleportConfirmBtn.addEventListener('click', () => {
      if (!teleportPickSq || gameState.status !== 'teleport_pick') return;
      const chosenSq = { r: teleportPickSq.r, c: teleportPickSq.c };

      if (net.mode === 'bot') {
        assignTeleportExitSquare(gameState, net.myColor, chosenSq);
        teleportPickSq = null;
        if (!gameState.teleporters[botRuntime.botColor]?.picked && typeof pickBotTeleportExitSq === 'function') {
          assignTeleportExitSquare(
            gameState,
            botRuntime.botColor,
            pickBotTeleportExitSq(gameState, botRuntime.botColor)
          );
        }
        if (gameState.teleporters.w.picked && gameState.teleporters.b.picked) {
          gameState.status = 'playing';
          if (gameState.historyFrames.length > 0) {
            gameState.historyFrames[0].teleporters = cloneTeleportersMeta(gameState.teleporters);
          }
          playSound('gameStart');
        }
        renderAll();
        scheduleBotActionIfNeeded();
      } else if (net.mode === 'online') {
        if (net.role === 'host') {
          assignTeleportExitSquare(gameState, net.myColor, chosenSq);
          teleportPickSq = null;
          if (gameState.teleporters.w.picked && gameState.teleporters.b.picked) {
            gameState.status = 'playing';
            if (gameState.historyFrames.length > 0) {
              gameState.historyFrames[0].teleporters = cloneTeleportersMeta(gameState.teleporters);
            }
            clockState.running = clockState.timed;
            clockState.lastSyncPerf = getNowPerf();
            playSound('gameStart');
          }
          broadcastHostState();
          renderAll();
        } else if (net.role === 'guest') {
          sendPacket(net.conn, { type: 'teleport_pick', sq: chosenSq });
          if (gameState.teleporters && gameState.teleporters[net.myColor]) {
            gameState.teleporters[net.myColor].picked = true;
            gameState.teleporters[net.myColor].exitSq = chosenSq;
          }
          teleportPickSq = null;
          renderAll();
        }
      } else {
        const whitePicked = Boolean(gameState.teleporters?.w?.picked);
        if (!whitePicked) {
          assignTeleportExitSquare(gameState, 'w', chosenSq);
          teleportPickSq = null;
          renderAll();
        } else {
          assignTeleportExitSquare(gameState, 'b', chosenSq);
          teleportPickSq = null;
          gameState.status = 'playing';
          if (gameState.historyFrames.length > 0) {
            gameState.historyFrames[0].teleporters = cloneTeleportersMeta(gameState.teleporters);
          }
          playSound('gameStart');
          renderAll();
        }
      }
    });
  }

  if (dom.diceAutoRollToggle) {
    dom.diceAutoRollToggle.addEventListener('change', (e) => {
      setDiceAutoRoll(Boolean(e.target?.checked));
    });
  }
  if (dom.rewindDangerToggle) {
    dom.rewindDangerToggle.addEventListener('change', (e) => {
      if (typeof setRewindShowMinefield === 'function') {
        setRewindShowMinefield(Boolean(e.target?.checked));
      }
    });
  }
  if (dom.diceRollBtn) {
    dom.diceRollBtn.addEventListener('click', () => executeDiceRollRequest());
  }
  if (dom.diceFeltWell) {
    dom.diceFeltWell.addEventListener('click', (e) => {
      if (e.target === dom.diceFeltWell && canCurrentUserRollDice()) {
        executeDiceRollRequest();
      }
    });
  }
  if (dom.dieCard1) {
    dom.dieCard1.addEventListener('click', () => handleDieCardClick(1));
  }
  if (dom.dieCard2) {
    dom.dieCard2.addEventListener('click', () => handleDieCardClick(2));
  }
  if (dom.diceSkipBtn) {
    dom.diceSkipBtn.addEventListener('click', () => executeDicePassTurn());
  }

  if (dom.premovePassTurnBtn) {
    dom.premovePassTurnBtn.addEventListener('click', () => executePremovePassTurn());
  }
  if (dom.premoveHandoffBtn) {
    dom.premoveHandoffBtn.addEventListener('click', () => advancePremoveLocalPhase('handoff'));
  }
  if (dom.premoveRevealBtn) {
    dom.premoveRevealBtn.addEventListener('click', () => advancePremoveLocalPhase('play'));
  }

  // P2P Chat & Chess Classification Badge / Emoji Picker + Leave Confirmation Modal
  renderChatEmojiPicker();
  if (dom.chatForm) {
    dom.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      sendChatMessage(dom.chatTextInput ? dom.chatTextInput.value : '');
    });
  }
  if (dom.chatEmojiBtn) {
    dom.chatEmojiBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (net.mode !== 'online' || opponentDisconnected) return;
      toggleChatEmojiPicker();
    });
  }
  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('click', (e) => {
      if (!chatPickerOpen) return;
      if (dom.chatEmojiPicker && dom.chatEmojiPicker.contains && dom.chatEmojiPicker.contains(e.target)) {
        return;
      }
      if (dom.chatEmojiBtn && dom.chatEmojiBtn.contains && dom.chatEmojiBtn.contains(e.target)) {
        return;
      }
      closeChatEmojiPicker();
    });
  }
  if (dom.leaveConfirmStayBtn) {
    dom.leaveConfirmStayBtn.addEventListener('click', closeLeaveConfirmModal);
  }
  if (dom.leaveConfirmYesBtn) {
    dom.leaveConfirmYesBtn.addEventListener('click', confirmLeaveOnlineMatch);
  }
  if (dom.leaveConfirmBackdrop) {
    dom.leaveConfirmBackdrop.addEventListener('click', (e) => {
      if (e.target === dom.leaveConfirmBackdrop) closeLeaveConfirmModal();
    });
  }

  // Analysis Mode, Game Review & PGN/FEN Importer Wiring
  if (dom.openAnalysisBtn) {
    dom.openAnalysisBtn.addEventListener('click', () => setAnalysisModeEnabled(!analysisState.enabled));
  }
  if (dom.analysisToggleBtn) {
    dom.analysisToggleBtn.addEventListener('click', () => setAnalysisModeEnabled(!analysisState.enabled));
  }
  if (dom.analysisCloseBtn) {
    dom.analysisCloseBtn.addEventListener('click', () => setAnalysisModeEnabled(false));
  }
  if (dom.analysisBranchPromoteBtn) {
    dom.analysisBranchPromoteBtn.addEventListener('click', () => {
      if (typeof promoteAnalysisVariationToMainLine === 'function') {
        promoteAnalysisVariationToMainLine();
      }
    });
  }
  if (dom.analysisBranchBackBtn) {
    dom.analysisBranchBackBtn.addEventListener('click', () => {
      if (typeof exitAnalysisVariation === 'function') exitAnalysisVariation();
    });
  }
  if (dom.analysisArrowsToggle) {
    dom.analysisArrowsToggle.addEventListener('change', (e) => {
      analysisState.showArrows = Boolean(e.target?.checked);
      renderArrowsOverlay();
    });
  }
  if (dom.analysisReviewBtn) {
    dom.analysisReviewBtn.addEventListener('click', () => runFullGameReview());
  }
  if (dom.analysisGraph) {
    dom.analysisGraph.addEventListener('click', (e) => {
      const evals = analysisState.review.evals;
      if (!analysisState.review.done || evals.length < 2) return;
      const rect = dom.analysisGraph.getBoundingClientRect();
      if (!rect || rect.width <= 0) return;
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
      const targetPly = Math.round(ratio * (evals.length - 1));
      stepHistoryTo(targetPly);
    });
  }
  if (dom.openPgnImportBtn) {
    dom.openPgnImportBtn.addEventListener('click', () => openPgnImportModal(false));
  }
  if (dom.analysisImportBtn) {
    dom.analysisImportBtn.addEventListener('click', () => openPgnImportModal(false));
  }
  if (dom.movesImportBtn) {
    dom.movesImportBtn.addEventListener('click', () => openPgnImportModal(false));
  }
  if (dom.pgnImportCancelBtn) {
    dom.pgnImportCancelBtn.addEventListener('click', closePgnImportModal);
  }
  if (dom.pgnImportBackdrop) {
    dom.pgnImportBackdrop.addEventListener('click', (e) => {
      if (e.target === dom.pgnImportBackdrop) closePgnImportModal();
    });
  }
  if (dom.pgnImportLoadBtn) {
    dom.pgnImportLoadBtn.addEventListener('click', () => {
      const raw = dom.pgnImportText ? dom.pgnImportText.value : '';
      const vChoice = dom.pgnImportVariant ? dom.pgnImportVariant.value : 'auto';
      loadImportedPgnOrFen(raw, vChoice);
    });
  }
  if (dom.pgnCopyFenBtn) {
    dom.pgnCopyFenBtn.addEventListener('click', () => {
      const st = buildStateAtPly(viewPly);
      const fen = stateToFEN(st, st.variant === 'crazyhouse');
      copyTextWithFeedback(fen, dom.pgnCopyFenBtn, 'Copy Current FEN');
    });
  }
  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('resize', () => {
      syncChatUnreadState();
      if (typeof updateCoachLaserOverlayOnViewportChange === 'function') {
        updateCoachLaserOverlayOnViewportChange();
      }
    });
    window.addEventListener(
      'scroll',
      () => {
        if (typeof updateCoachLaserOverlayOnViewportChange === 'function') {
          updateCoachLaserOverlayOnViewportChange();
        }
      },
      { passive: true }
    );
  }

  // Live 100ms clock refresh
  if (clockState.intervalId) clearInterval(clockState.intervalId);
  clockState.intervalId = setInterval(tickClocksUIAndAuthority, 100);

  renderAll();
  checkAutoJoinFromUrl();

  if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && net.mode === 'online') {
        if (typeof handleOnlineVisibilityResume === 'function') {
          handleOnlineVisibilityResume(false);
        }
      }
    });
  }

  if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
    window.addEventListener('online', () => {
      if (net.mode === 'online' && typeof handleOnlineVisibilityResume === 'function') {
        handleOnlineVisibilityResume(true);
      } else if (net.peer && net.peer.disconnected && !net.peer.destroyed) {
        try { net.peer.reconnect(); } catch (_) {}
      }
    });
  }
}

if (typeof document !== 'undefined') {
  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initUI);
  } else {
    initUI();
  }
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = {
    VARIANT_DEFS,
    getVariantDef,
    PIECE_DEFS,
    INITIAL_BOARD,
    createInitialState,
    getLegalMovesForSquare,
    getDisplayedLegalMovesForSquare,
    getLegalDropMoves,
    getAllLegalMoves,
    getPremoveTargetsForSquare,
    getPremoveDropTargets,
    getProjectedPremoveState,
    applyPremoveStepToState,
    doesPremoveRequirePromotion,
    computeVisibleSquares,
    applyMove,
    tryMakeMove,
    tryMakeDrop,
    computePositionKey,
    isSquareAttacked,
    isInCheck,
    computeDisplayElo,
    sanitizePlayerName,
    extractCleanGameCode,
    extractCleanPartyCode: extractCleanGameCode,
    validateAndHydrateState,
    serializeAuthoritativeState,
    serializeStateForPeer,
    checkSecretQueenPinInteraction,
    revealSecretQueen,
    assignSecretQueen,
    isStandardPawnMove,
    createCustomState,
    validateCustomPosition,
    goHome,
    editorState,
    DICE_PIECE_MAP,
    PIECE_TO_DIE_MAP,
    createPendingDiceState,
    canCastleWithDice,
    setDiceRoll,
    prepareTurnDice,
    rollDiceForState,
    applyDicePassTurn,
    getInviteVariantSlug,
    buildInviteUrl,
    CHESS_CHAT_BADGES,
    CHAT_QUICK_EMOJIS,
    tokenizeChatText,
    sanitizeChatText,
    normalizeIncomingChatPacket,
    handleIncomingChatPacket,
    setMobileTab,
    setDesktopTab,
    openLeaveConfirmModal,
    closeLeaveConfirmModal,
    openBoardEditor,
    closeBoardEditor,
    SCHRODINGER_INITIAL_BOARD,
    createInitialSchrodingerMeta,
    isQuantumType,
    getSchrodingerSquareColor,
    computeSchrodingerSideAnalysis,
    resolveSchrodingerState,
    isSchrodingerSideFeasible,
    canSchrodingerPieceMoveAs,
    canCornerCastleInSchrodinger,
    getSchrodingerHintForSquare,
    isPremoveChessState,
    getPremoveVisiblePly,
    getPremoveFrameAtPly,
    getPremoveVisibleState,
    getPremoveChessLegalMovesForSquare,
    resolvePremoveMoveOnActualBoard,
    applyPremoveChessMove,
    applyPremovePassTurn,
    describePremoveOutcomeForMover,
    advancePremoveLocalPhase,
    BOT_ELO_MIN,
    BOT_ELO_MAX,
    BOT_ELO_DEFAULT,
    clampBotElo,
    getBotTierLabel,
    getBotEngineName,
    usesWasmUciEngine,
    stateToFEN,
    parseUciMoveForState,
    getBotUciSettings,
    selectBotMoveByElo,
    findBestTier2BotMove,
    pickBotSecretQueenCol,
    botConfig,
    botRuntime,
    normalizeImportedVariantName,
    looksLikeFenString,
    parseFenToState,
    parsePgnToState,
    parseFenOrPgnInput,
    analysisState,
    isSecretAssistName,
    isSecretAssistActive,
    getAnalysisEngineKind,
    getAnalysisEngineDisplayName,
    buildStateAtPly,
    cpToWhiteWinPct,
    formatEvalText,
    formatUciPvToSan,
    hasBothKingsOnBoard,
    classifyMoveQuality,
    setAnalysisModeEnabled,
    loadImportedPgnOrFen,
    openPgnImportModal,
    closePgnImportModal,
    LASER_CLASSIFICATIONS,
    LASER_TIER_NAMES,
    getLaserClassificationInfo,
    getLaserTier,
    isLaserChessState,
    isLaserResolvingState,
    createInitialLaserMeta,
    cloneLaserMeta,
    isLaserBookPosition,
    laserCpToExpectedPoints,
    getLaserKingCaptureMoves,
    findKingSquareOnBoard,
    detectLaserBrilliantSacrifice,
    classifyLaserMove,
    getLaserTargetSquareForMove,
    computeLaserResolutionEvent,
    applyLaserSettlementToState,
    laserRuntime,
    isLaserResolvingNow,
    stopLaserEngineWork,
    resetLaserRuntimeForNewMatch,
    beginLaserMoveResolution,
    LASER_COACHES,
    COACH_FUNNY_HOLD_MS,
    COACH_DRAW_CLASH_DURATIONS,
    coachLaserVisual,
    isLaserDrawStatus,
    resetCoachLaserVisuals,
    computeCoachLaserGeometry,
    getCoachAvatarStateForSide,
    startCoachDrawClashSequence,
    inferLaseredPieceCode,
    isTeleportChessState,
    createInitialTeleporterSideMeta,
    createInitialTeleportersMeta,
    cloneTeleportersMeta,
    assignTeleportExitSquare,
    getTeleportExitAvailability,
    getTeleporterStatusForSide,
    executeTeleportOnBoard,
    generateTeleportLegalMovesForSquare,
    pickBotTeleportExitSq,
    isRewindChessState,
    rewindSqToIdx,
    rewindIdxToSq,
    createInitialRewindGrid,
    cloneRewindGrid,
    addRewindHistorySq,
    applyMoveToRewindGrid,
    isSquareAttackedByRewind,
    computeRewindMinefieldMap,
    getRewindMetaAt,
    countRemainingRewinds,
    generateRewindLegalMovesForSquare,
    computeRewindPositionKeyPart,
    serializeRewindGridCompact,
    hydrateRewindGrid,
    TRAPDOOR_DROP_PLY,
    isTrapdoorChessState,
    isOuterRingSquare,
    isTrapdoorCollapsed,
    isSquareInActiveBoard,
    getTrapdoorPromoRow,
    createInitialTrapdoorMeta,
    cloneTrapdoorMeta,
    getTrapdoorTurnsRemaining,
    countOuterRingPiecesForSide,
    executeTrapdoorDrop,
    computeTrapdoorPositionKeyPart,
    evaluateAllTeleportExitSquares,
    isAnalysisExploreBoardActive,
    getInteractiveExploreState,
    enterAnalysisVariationAtPly,
    promoteAnalysisVariationToMainLine,
    exitAnalysisVariation,
    playAnalysisPvPrefix,
    getAnalysisLineQuality,
    classifyReviewMoveRich,
    computeAnalysisPositionKey
  };
}
