// Surveyor phone PWA translations (English, Hindi, Gujarati) — required by .agents/rules/ui.md.

export type SurveyorLocale = 'en' | 'hi' | 'gu';

export interface SurveyorStrings {
  appTitle: string;
  backToDesk: string;
  greeting: string;
  switchPin: string;
  doneToday: string;
  waitingSync: string;
  photosWaiting: string;
  syncNow: string;
  gateInSurvey: string;
  gateOutSurvey: string;
  reinspection: string;
  reeferPti: string;
  locate: string;
  pending: string;
  surveys: string;
  queueBannerTitle: (count: number) => string;
  queueBannerBody: string;
  startQuickSurvey: string;
  waitingAtLane: string;
  quickSurvey: string;
  fullSurvey: string;
  containerNo: string;
  grade: string;
  cleanliness: string;
  sendTo: string;
  remarks: string;
  addPhoto: string;
  saveSurvey: string;
  savedOnDevice: string;
  noWaitingTrucks: string;
  noPendingPhotos: string;
  addPhotosLater: string;
  navHome: string;
  navGateIn: string;
  navGateOut: string;
  navLocate: string;
  navQueue: string;
}

const EN: SurveyorStrings = {
  appTitle: 'MAPS Surveyor',
  backToDesk: 'Back to desk',
  greeting: 'Good day,',
  switchPin: 'Switch PIN',
  doneToday: 'Done today',
  waitingSync: 'Waiting sync',
  photosWaiting: 'Photos queue',
  syncNow: 'Sync Now',
  gateInSurvey: 'Gate-In Survey',
  gateOutSurvey: 'Gate-Out Survey',
  reinspection: 'Re-inspection',
  reeferPti: 'Reefer PTI Check',
  locate: 'Locate',
  pending: 'Pending',
  surveys: 'Surveys',
  queueBannerTitle: (n) => `Gate-In queue: ${n} waiting`,
  queueBannerBody: 'Use Quick Survey to clear trucks faster and add the 8 photos inside the yard within 24h.',
  startQuickSurvey: 'Start Quick Survey',
  waitingAtLane: 'Waiting at Survey Lane',
  quickSurvey: 'Quick survey',
  fullSurvey: 'Full survey',
  containerNo: 'Container number (ISO 6346)',
  grade: 'Grade',
  cleanliness: 'Cleanliness',
  sendTo: 'Send to',
  remarks: 'Remarks',
  addPhoto: 'Add photo',
  saveSurvey: 'Save Survey',
  savedOnDevice: 'Saved on this device — syncing in background.',
  noWaitingTrucks: 'No trucks waiting at the survey lane.',
  noPendingPhotos: 'All Quick Surveys have complete photos.',
  addPhotosLater: 'Add photos',
  navHome: 'Home',
  navGateIn: 'Gate-In',
  navGateOut: 'Gate-Out',
  navLocate: 'Locate',
  navQueue: 'Queue',
};

const HI: SurveyorStrings = {
  appTitle: 'MAPS सर्वेयर',
  backToDesk: 'डेस्क पर लौटें',
  greeting: 'नमस्ते,',
  switchPin: 'पिन बदलें',
  doneToday: 'आज पूर्ण',
  waitingSync: 'सिंक बाकी',
  photosWaiting: 'फोटो कतार',
  syncNow: 'अभी सिंक करें',
  gateInSurvey: 'गेट-इन सर्वे',
  gateOutSurvey: 'गेट-आउट सर्वे',
  reinspection: 'पुनः निरीक्षण',
  reeferPti: 'रीफर PTI जांच',
  locate: 'लोकेट',
  pending: 'लंबित',
  surveys: 'सर्वे',
  queueBannerTitle: (n) => `गेट-इन कतार: ${n} ट्रक बाकी`,
  queueBannerBody: 'ट्रक जल्दी निकालने के लिए क्विक सर्वे करें और 8 फोटो यार्ड में 24 घंटे में जोड़ें।',
  startQuickSurvey: 'क्विक सर्वे शुरू करें',
  waitingAtLane: 'सर्वे लेन में प्रतीक्षारत',
  quickSurvey: 'क्विक सर्वे',
  fullSurvey: 'फुल सर्वे',
  containerNo: 'कंटेनर नंबर (ISO 6346)',
  grade: 'ग्रेड',
  cleanliness: 'सफाई',
  sendTo: 'भेजें',
  remarks: 'टिप्पणी',
  addPhoto: 'फोटो जोड़ें',
  saveSurvey: 'सर्वे सेव करें',
  savedOnDevice: 'फोन में सुरक्षित — बैकग्राउंड में सिंक हो रहा है।',
  noWaitingTrucks: 'सर्वे लेन में कोई ट्रक प्रतीक्षा में नहीं है।',
  noPendingPhotos: 'सभी क्विक सर्वे की फोटो पूर्ण हैं।',
  addPhotosLater: 'फोटो जोड़ें',
  navHome: 'होम',
  navGateIn: 'गेट-इन',
  navGateOut: 'गेट-आउट',
  navLocate: 'खोजें',
  navQueue: 'कतार',
};

const GU: SurveyorStrings = {
  appTitle: 'MAPS સર્વેયર',
  backToDesk: 'ડેસ્ક પર પાછા જાઓ',
  greeting: 'નમસ્તે,',
  switchPin: 'PIN બદલો',
  doneToday: 'આજે પૂર્ણ',
  waitingSync: 'સિંક બાકી',
  photosWaiting: 'ફોટો કતાર',
  syncNow: 'હવે સિંક કરો',
  gateInSurvey: 'ગેટ-ઇન સર્વે',
  gateOutSurvey: 'ગેટ-આઉટ સર્વે',
  reinspection: 'ફરી તપાસ',
  reeferPti: 'રીફર PTI તપાસ',
  locate: 'લોકેટ',
  pending: 'બાકી',
  surveys: 'સર્વે',
  queueBannerTitle: (n) => `ગેટ-ઇન કતાર: ${n} ટ્રક બાકી`,
  queueBannerBody: 'ટ્રક ઝડપથી કાઢવા ક્વિક સર્વે કરો અને 8 ફોટા યાર્ડમાં 24 કલાકમાં ઉમેરો.',
  startQuickSurvey: 'ક્વિક સર્વે શરૂ કરો',
  waitingAtLane: 'સર્વે લેનમાં રાહ જોતા',
  quickSurvey: 'ક્વિક સર્વે',
  fullSurvey: 'ફુલ સર્વે',
  containerNo: 'કન્ટેનર નંબર (ISO 6346)',
  grade: 'ગ્રેડ',
  cleanliness: 'સફાઈ',
  sendTo: 'મોકલો',
  remarks: 'નોંધ',
  addPhoto: 'ફોટો ઉમેરો',
  saveSurvey: 'સર્વે સેવ કરો',
  savedOnDevice: 'ફોનમાં સચવાયું — બેકગ્રાઉન્ડમાં સિંક થઈ રહ્યું છે.',
  noWaitingTrucks: 'સર્વે લેનમાં કોઈ ટ્રક બાકી નથી.',
  noPendingPhotos: 'બધા ક્વિક સર્વેના ફોટા પૂર્ણ છે.',
  addPhotosLater: 'ફોટા ઉમેરો',
  navHome: 'હોમ',
  navGateIn: 'ગેટ-ઇન',
  navGateOut: 'ગેટ-આઉટ',
  navLocate: 'શોધો',
  navQueue: 'કતાર',
};

export const SURVEYOR_I18N: Record<SurveyorLocale, SurveyorStrings> = {
  en: EN,
  hi: HI,
  gu: GU,
};
