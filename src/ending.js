'use strict';
// Pure guard evaluator. Does not send commands or change switcher state.
function endingBlockReason(s) {
    if (!s.connected || !s.me) return 'ATEM desconectado ou sem estado';
    if (s.endingBusy) return 'Encerramento em andamento';
    if (s.audioBusy) return 'Áudio ocupado';
    if (s.transitionBusy || s.me.transitionPosition?.inTransition) return 'Transição em andamento';
    if (s.tbarBusy || s.tbarPump || s.partial || Number(s.me.transitionPosition?.handlePosition ?? 0) !== 0) return 'Passador manual fora do repouso';
    if (s.me.programInput == null || s.me.previewInput == null) return 'Fontes ainda não sincronizadas';
    if (s.me.programInput !== 3010 && (!s.mix || !s.bgOnly || !Number.isInteger(s.me.transitionSettings?.mix?.rate))) return 'Selecione MIX e somente BKGD no ATEM';
    if (!s.micsAvailable) return 'MIC 1 ou MIC 2 indisponível';
    return null;
}
module.exports = { endingBlockReason };
