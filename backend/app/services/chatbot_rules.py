"""Local, deterministic safety guidance for the SafeSteps chat screen."""

import re
import unicodedata


INTENT_TERMS = {
    "emergency": {
        "en": ("i feel unsafe", "i am unsafe", "not safe", "unsafe", "immediate danger", "in danger", "being followed", "someone is following", "help me now", "threatened", "hurt me"),
        "ta": ("பாதுகாப்பில்லை", "பாதுகாப்பாக இல்லை", "உடனடி ஆபத்து", "ஆபத்தில்", "பின்தொடர்கிறார்", "உதவி தேவை"),
        "kn": ("ಸುರಕ್ಷಿತವಾಗಿಲ್ಲ", "ತಕ್ಷಣದ ಅಪಾಯ", "ಅಪಾಯದಲ್ಲಿದ್ದೇನೆ", "ಹಿಂಬಾಲಿಸುತ್ತಿದ್ದಾರೆ", "ಸಹಾಯ ಬೇಕು"),
    },
    "sos": {
        "en": ("sos", "activate sos", "send sos", "emergency button", "panic button"),
        "ta": ("sos", "அவசர எச்சரிக்கை", "எச்சரிக்கையை செயல்படுத்து"),
        "kn": ("sos", "ತುರ್ತು ಎಚ್ಚರಿಕೆ", "ಎಚ್ಚರಿಕೆ ಸಕ್ರಿಯಗೊಳಿಸು"),
    },
    "contacts": {
        "en": ("emergency contact", "trusted contact", "add contact", "manage contact", "contact list"),
        "ta": ("அவசர தொடர்பு", "நம்பகமான தொடர்பு", "தொடர்பை சேர்க்க", "தொடர்புகளை நிர்வகிக்க"),
        "kn": ("ತುರ್ತು ಸಂಪರ್ಕ", "ನಂಬಿಕೆಯ ಸಂಪರ್ಕ", "ಸಂಪರ್ಕ ಸೇರಿಸು", "ಸಂಪರ್ಕ ನಿರ್ವಹಿಸು"),
    },
    "travel": {
        "en": ("journey", "travel", "route", "commute", "walk home", "safer trip"),
        "ta": ("பயணம்", "பயணத்தை", "வழி", "பாதை", "வீட்டிற்கு நடந்து"),
        "kn": ("ಪ್ರಯಾಣ", "ಮಾರ್ಗ", "ದಾರಿ", "ಮನೆಗೆ ನಡೆ"),
    },
    "harassment": {
        "en": ("harassment", "harassed", "report abuse", "report an incident", "file a complaint", "stalking"),
        "ta": ("துன்புறுத்தல்", "துன்புறுத்தலை", "புகார்", "சம்பவத்தை தெரிவிக்க", "பின்தொடர்தல்"),
        "kn": ("ಕಿರುಕುಳ", "ದೂರು", "ಘಟನೆ ವರದಿ", "ಹಿಂಬಾಲಿಸುವುದು"),
    },
    "evidence": {
        "en": ("evidence portal", "evidence", "recording", "uploaded video", "video evidence"),
        "ta": ("ஆதார போர்டல்", "ஆதாரம்", "வீடியோ", "பதிவு"),
        "kn": ("ಸಾಕ್ಷ್ಯ ಪೋರ್ಟಲ್", "ಸಾಕ್ಷ್ಯ", "ವೀಡಿಯೊ", "ರೆಕಾರ್ಡಿಂಗ್"),
    },
    "location": {
        "en": ("gps", "location sharing", "share my location", "current location", "location permission", "live location"),
        "ta": ("gps", "இருப்பிடத்தை பகிர்", "எனது இருப்பிடம்", "நேரடி இருப்பிடம்", "இருப்பிட அனுமதி"),
        "kn": ("gps", "ಸ್ಥಳ ಹಂಚಿಕೆ", "ನನ್ನ ಸ್ಥಳ", "ಲೈವ್ ಸ್ಥಳ", "ಸ್ಥಳ ಅನುಮತಿ"),
    },
    "safety": {
        "en": ("personal safety", "stay safe", "safety tips", "protect myself"),
        "ta": ("தனிப்பட்ட பாதுகாப்பு", "பாதுகாப்பாக இருக்க", "பாதுகாப்பு ஆலோசனை"),
        "kn": ("ವೈಯಕ್ತಿಕ ಸುರಕ್ಷತೆ", "ಸುರಕ್ಷಿತವಾಗಿರಲು", "ಸುರಕ್ಷತಾ ಸಲಹೆ"),
    },
}


RESPONSES = {
    "emergency": {
        "en": "If you are in immediate danger, move toward a staffed or public place if you can and contact someone you trust. In India, call 112 when it is safe to do so. You can open SOS and choose to confirm an alert there; this chat has not contacted anyone or activated SOS.",
        "ta": "உடனடி ஆபத்தில் இருந்தால், முடிந்தால் மக்கள் அல்லது பணியாளர்கள் உள்ள இடத்திற்குச் செல்லுங்கள்; நம்பகமான ஒருவரைத் தொடர்புகொள்ளுங்கள். இந்தியாவில் பாதுகாப்பாக இருக்கும் போது 112-ஐ அழைக்கவும். SOS திரையைத் திறந்து, அங்கே நீங்கள் உறுதிப்படுத்தலாம்; இந்த அரட்டை யாரையும் தொடர்புகொள்ளவோ SOS-ஐ செயல்படுத்தவோ இல்லை.",
        "kn": "ತಕ್ಷಣದ ಅಪಾಯವಿದ್ದರೆ, ಸಾಧ್ಯವಾದರೆ ಜನರು ಅಥವಾ ಸಿಬ್ಬಂದಿ ಇರುವ ಸ್ಥಳಕ್ಕೆ ಹೋಗಿ ಮತ್ತು ನಂಬಿಕೆಯ ವ್ಯಕ್ತಿಯನ್ನು ಸಂಪರ್ಕಿಸಿ. ಭಾರತದಲ್ಲಿ ಸುರಕ್ಷಿತವಾಗಿದ್ದಾಗ 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ. SOS ಪರದೆಯನ್ನು ತೆರೆಯಿರಿ; ಅಲ್ಲಿ ನೀವು ಎಚ್ಚರಿಕೆಯನ್ನು ದೃಢೀಕರಿಸಬಹುದು. ಈ ಚಾಟ್ ಯಾರನ್ನೂ ಸಂಪರ್ಕಿಸಿಲ್ಲ ಅಥವಾ SOS ಸಕ್ರಿಯಗೊಳಿಸಿಲ್ಲ.",
    },
    "sos": {
        "en": "Open the SOS screen and press and hold its SOS control for about 3 seconds. Review and confirm the on-screen alert before it is submitted. This chat cannot activate SOS; only the existing SOS screen can submit an alert after your confirmation.",
        "ta": "SOS திரையைத் திறந்து, SOS பொத்தானை சுமார் 3 விநாடிகள் அழுத்திப் பிடிக்கவும். திரையில் காட்டப்படும் எச்சரிக்கையைப் பார்த்து உறுதிப்படுத்திய பிறகே அது அனுப்பப்படும். இந்த அரட்டை SOS-ஐ செயல்படுத்தாது; உங்கள் உறுதிப்படுத்தலுக்குப் பிறகு உள்ள SOS திரை மட்டுமே எச்சரிக்கையை அனுப்பும்.",
        "kn": "SOS ಪರದೆಯನ್ನು ತೆರೆಯಿರಿ ಮತ್ತು ಅದರ SOS ನಿಯಂತ್ರಣವನ್ನು ಸುಮಾರು 3 ಸೆಕೆಂಡು ಒತ್ತಿಹಿಡಿಯಿರಿ. ಪರದೆಯಲ್ಲಿನ ಎಚ್ಚರಿಕೆಯನ್ನು ಪರಿಶೀಲಿಸಿ ದೃಢೀಕರಿಸಿದ ನಂತರವೇ ಅದು ಸಲ್ಲಿಕೆಯಾಗುತ್ತದೆ. ಈ ಚಾಟ್ SOS ಸಕ್ರಿಯಗೊಳಿಸುವುದಿಲ್ಲ; ನಿಮ್ಮ ದೃಢೀಕರಣದ ನಂತರ ಇರುವ SOS ಪರದೆಯೇ ಎಚ್ಚರಿಕೆಯನ್ನು ಕಳುಹಿಸಬಹುದು.",
    },
    "contacts": {
        "en": "Open Emergency Contacts to add, edit, or remove trusted people. Check that each phone number is correct and that the person agrees to be a contact. An SOS alert may use saved contacts only after you confirm it in the SOS flow; this chat has not notified them.",
        "ta": "நம்பகமானவர்களைச் சேர்க்க, திருத்த அல்லது நீக்க அவசர தொடர்புகள் திரையைத் திறக்கவும். தொலைபேசி எண்களைச் சரிபார்த்து, அந்த நபர் தொடர்பாக இருக்க ஒப்புக்கொண்டதை உறுதிப்படுத்தவும். SOS செயல்முறையில் நீங்கள் உறுதிப்படுத்திய பிறகே சேமித்த தொடர்புகள் பயன்படுத்தப்படலாம்; இந்த அரட்டை அவர்களுக்கு அறிவிக்கவில்லை.",
        "kn": "ನಂಬಿಕೆಯ ವ್ಯಕ್ತಿಗಳನ್ನು ಸೇರಿಸಲು, ತಿದ್ದಲು ಅಥವಾ ತೆಗೆದುಹಾಕಲು ತುರ್ತು ಸಂಪರ್ಕಗಳ ಪರದೆಯನ್ನು ತೆರೆಯಿರಿ. ಫೋನ್ ಸಂಖ್ಯೆಗಳು ಸರಿಯಾಗಿವೆಯೇ ಮತ್ತು ಆ ವ್ಯಕ್ತಿ ಒಪ್ಪಿದ್ದಾರೆಯೇ ಪರಿಶೀಲಿಸಿ. SOS ಪ್ರಕ್ರಿಯೆಯಲ್ಲಿ ನೀವು ದೃಢೀಕರಿಸಿದ ನಂತರವೇ ಉಳಿಸಿದ ಸಂಪರ್ಕಗಳನ್ನು ಬಳಸಬಹುದು; ಈ ಚಾಟ್ ಅವರಿಗೆ ತಿಳಿಸಿಲ್ಲ.",
    },
    "travel": {
        "en": "Before leaving, share your plan with someone you trust, choose a well-lit route with open businesses or staffed places, and check transport details. Keep your phone charged and decide where you can ask for help. Use the Safety Map for route information; it cannot guarantee a route is safe.",
        "ta": "புறப்படுவதற்கு முன் உங்கள் பயணத் திட்டத்தை நம்பகமானவருடன் பகிர்ந்து கொள்ளுங்கள். வெளிச்சமுள்ள, கடைகள் அல்லது பணியாளர்கள் உள்ள வழியைத் தேர்ந்தெடுத்து போக்குவரத்து விவரங்களைச் சரிபார்க்கவும். தொலைபேசியை சார்ஜ் செய்து, உதவி கேட்கக்கூடிய இடங்களை முன்கூட்டியே அறியுங்கள். வழி தகவலுக்கு பாதுகாப்பு வரைபடத்தைப் பயன்படுத்தலாம்; அது பாதுகாப்பை உறுதி செய்யாது.",
        "kn": "ಹೊರಡುವ ಮೊದಲು ನಿಮ್ಮ ಪ್ರಯಾಣದ ಯೋಜನೆಯನ್ನು ನಂಬಿಕೆಯ ವ್ಯಕ್ತಿಯೊಂದಿಗೆ ಹಂಚಿಕೊಳ್ಳಿ. ಬೆಳಕು ಇರುವ, ಅಂಗಡಿಗಳು ಅಥವಾ ಸಿಬ್ಬಂದಿ ಇರುವ ಮಾರ್ಗವನ್ನು ಆರಿಸಿ ಮತ್ತು ಸಾರಿಗೆ ವಿವರಗಳನ್ನು ಪರಿಶೀಲಿಸಿ. ಫೋನ್ ಚಾರ್ಜ್ ಮಾಡಿ; ಸಹಾಯ ಕೇಳಬಹುದಾದ ಸ್ಥಳಗಳನ್ನು ತಿಳಿದುಕೊಳ್ಳಿ. ಮಾರ್ಗದ ಮಾಹಿತಿಗೆ ಸುರಕ್ಷತಾ ನಕ್ಷೆ ಬಳಸಿ; ಅದು ಮಾರ್ಗ ಸುರಕ್ಷಿತವೆಂದು ಖಾತರಿ ನೀಡುವುದಿಲ್ಲ.",
    },
    "harassment": {
        "en": "If it is safe, move somewhere public and contact a trusted person. Use Report Incident to document what happened; include only details you are comfortable sharing. For immediate danger in India, call 112 when safe. This chat has not filed a report or contacted authorities.",
        "ta": "பாதுகாப்பாக இருந்தால், பொது இடத்திற்குச் சென்று நம்பகமான ஒருவரைத் தொடர்புகொள்ளுங்கள். நடந்ததை பதிவு செய்ய சம்பவத்தைப் புகாரளி திரையைப் பயன்படுத்துங்கள்; பகிர விரும்பும் விவரங்களை மட்டும் சேர்க்கவும். இந்தியாவில் உடனடி ஆபத்து இருந்தால் பாதுகாப்பாக 112-ஐ அழைக்கவும். இந்த அரட்டை புகார் அளிக்கவோ அதிகாரிகளைத் தொடர்புகொள்ளவோ இல்லை.",
        "kn": "ಸುರಕ್ಷಿತವಾಗಿದ್ದರೆ ಸಾರ್ವಜನಿಕ ಸ್ಥಳಕ್ಕೆ ಹೋಗಿ ನಂಬಿಕೆಯ ವ್ಯಕ್ತಿಯನ್ನು ಸಂಪರ್ಕಿಸಿ. ನಡೆದದ್ದನ್ನು ದಾಖಲಿಸಲು ಘಟನೆ ವರದಿ ಪರದೆಯನ್ನು ಬಳಸಿ; ಹಂಚಲು ನಿಮಗೆ ಅನುಕೂಲವಾದ ವಿವರಗಳನ್ನು ಮಾತ್ರ ಸೇರಿಸಿ. ಭಾರತದಲ್ಲಿ ತಕ್ಷಣದ ಅಪಾಯವಿದ್ದರೆ ಸುರಕ್ಷಿತವಾಗಿದ್ದಾಗ 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ. ಈ ಚಾಟ್ ವರದಿ ಸಲ್ಲಿಸಿಲ್ಲ ಅಥವಾ ಅಧಿಕಾರಿಗಳನ್ನು ಸಂಪರ್ಕಿಸಿಲ್ಲ.",
    },
    "evidence": {
        "en": "The Officer Evidence Portal is for authorized officers. SOS video evidence can be recorded only after you confirm an SOS and grant the required permissions; incident evidence is uploaded only through its existing report flow. This chat does not record or upload anything.",
        "ta": "அதிகாரி ஆதார போர்டல் அங்கீகரிக்கப்பட்ட அதிகாரிகளுக்கானது. SOS-ஐ நீங்கள் உறுதிப்படுத்தி தேவையான அனுமதிகளை வழங்கிய பிறகே SOS வீடியோ பதிவு செய்யப்படும்; சம்பவ ஆதாரம் உள்ள அறிக்கை செயல்முறை வழியாக மட்டுமே பதிவேற்றப்படும். இந்த அரட்டை எதையும் பதிவு செய்யவோ பதிவேற்றவோ இல்லை.",
        "kn": "ಅಧಿಕಾರಿ ಸಾಕ್ಷ್ಯ ಪೋರ್ಟಲ್ ಅಧಿಕೃತ ಅಧಿಕಾರಿಗಳಿಗಾಗಿ. ನೀವು SOS ದೃಢೀಕರಿಸಿ ಅಗತ್ಯ ಅನುಮತಿಗಳನ್ನು ನೀಡಿದ ನಂತರವೇ SOS ವೀಡಿಯೊ ದಾಖಲಿಸಬಹುದು; ಘಟನೆ ಸಾಕ್ಷ್ಯವನ್ನು ಅದರ ವರದಿ ಪ್ರಕ್ರಿಯೆಯ ಮೂಲಕ ಮಾತ್ರ ಅಪ್‌ಲೋಡ್ ಮಾಡಬಹುದು. ಈ ಚಾಟ್ ಏನನ್ನೂ ದಾಖಲಿಸುವುದಿಲ್ಲ ಅಥವಾ ಅಪ್‌ಲೋಡ್ ಮಾಡುವುದಿಲ್ಲ.",
    },
    "location": {
        "en": "The Safety Map can show your current location after you grant permission. The SOS flow may include location when available; the incident report has a location field you can fill in. Review each screen before submitting. This chat does not access or share your GPS location.",
        "ta": "இருப்பிட அனுமதி வழங்கிய பிறகு பாதுகாப்பு வரைபடம் உங்கள் தற்போதைய இருப்பிடத்தைக் காட்டலாம். இருப்பிடம் கிடைத்தால் SOS செயல்முறையில் சேர்க்கப்படலாம்; சம்பவ அறிக்கையில் நீங்கள் நிரப்பக்கூடிய இருப்பிடப் புலம் உள்ளது. அனுப்புவதற்கு முன் ஒவ்வொரு திரையையும் சரிபார்க்கவும். இந்த அரட்டை உங்கள் GPS இருப்பிடத்தை அணுகவோ பகிரவோ இல்லை.",
        "kn": "ಸ್ಥಳ ಅನುಮತಿ ನೀಡಿದ ನಂತರ ಸುರಕ್ಷತಾ ನಕ್ಷೆ ನಿಮ್ಮ ಪ್ರಸ್ತುತ ಸ್ಥಳವನ್ನು ತೋರಿಸಬಹುದು. ಲಭ್ಯವಿದ್ದರೆ SOS ಪ್ರಕ್ರಿಯೆಯಲ್ಲಿ ಸ್ಥಳ ಸೇರಬಹುದು; ಘಟನೆ ವರದಿಯಲ್ಲಿ ನೀವು ತುಂಬಬಹುದಾದ ಸ್ಥಳದ ಕ್ಷೇತ್ರವಿದೆ. ಸಲ್ಲಿಸುವ ಮೊದಲು ಪ್ರತಿ ಪರದೆಯನ್ನು ಪರಿಶೀಲಿಸಿ. ಈ ಚಾಟ್ ನಿಮ್ಮ GPS ಸ್ಥಳವನ್ನು ಪ್ರವೇಶಿಸುವುದಿಲ್ಲ ಅಥವಾ ಹಂಚುವುದಿಲ್ಲ.",
    },
    "safety": {
        "en": "Trust your instincts. Move toward a public or staffed place, let someone you trust know your plan, keep your phone accessible, and identify a way to leave. If danger is immediate in India, call 112 when safe. I can also help with travel, SOS, contacts, reporting, or location questions.",
        "ta": "உங்கள் உள்ளுணர்வை நம்புங்கள். பொது அல்லது பணியாளர்கள் உள்ள இடத்திற்குச் செல்லுங்கள்; உங்கள் திட்டத்தை நம்பகமானவரிடம் தெரிவியுங்கள்; தொலைபேசியை அணுகக்கூடிய இடத்தில் வைத்துக் கொண்டு வெளியேறும் வழியை அறியுங்கள். இந்தியாவில் உடனடி ஆபத்து இருந்தால் பாதுகாப்பாக 112-ஐ அழைக்கவும். பயணம், SOS, தொடர்புகள், புகார் அல்லது இருப்பிடம் பற்றியும் கேட்கலாம்.",
        "kn": "ನಿಮ್ಮ ಒಳಮನಸ್ಸನ್ನು ನಂಬಿ. ಸಾರ್ವಜನಿಕ ಅಥವಾ ಸಿಬ್ಬಂದಿ ಇರುವ ಸ್ಥಳಕ್ಕೆ ಹೋಗಿ, ನಿಮ್ಮ ಯೋಜನೆಯನ್ನು ನಂಬಿಕೆಯ ವ್ಯಕ್ತಿಗೆ ತಿಳಿಸಿ, ಫೋನ್ ಕೈಗೆಟುಕುವಂತೆ ಇಟ್ಟುಕೊಳ್ಳಿ ಮತ್ತು ಹೊರಹೋಗುವ ಮಾರ್ಗವನ್ನು ಗುರುತಿಸಿ. ಭಾರತದಲ್ಲಿ ತಕ್ಷಣದ ಅಪಾಯವಿದ್ದರೆ ಸುರಕ್ಷಿತವಾಗಿದ್ದಾಗ 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ. ಪ್ರಯಾಣ, SOS, ಸಂಪರ್ಕಗಳು, ವರದಿ ಅಥವಾ ಸ್ಥಳದ ಬಗ್ಗೆ ಕೇಳಬಹುದು.",
    },
    "fallback": {
        "en": "I can help with immediate safety, safer travel, SOS, emergency contacts, harassment reports, GPS sharing, and the evidence portal. Try asking about one of these topics. If you are in immediate danger in India, call 112 when safe.",
        "ta": "உடனடி பாதுகாப்பு, பாதுகாப்பான பயணம், SOS, அவசர தொடர்புகள், துன்புறுத்தல் புகார்கள், GPS பகிர்வு மற்றும் ஆதார போர்டல் பற்றி உதவ முடியும். இவற்றில் ஒன்றைப் பற்றி கேளுங்கள். இந்தியாவில் உடனடி ஆபத்து இருந்தால் பாதுகாப்பாக 112-ஐ அழைக்கவும்.",
        "kn": "ತಕ್ಷಣದ ಸುರಕ್ಷತೆ, ಸುರಕ್ಷಿತ ಪ್ರಯಾಣ, SOS, ತುರ್ತು ಸಂಪರ್ಕಗಳು, ಕಿರುಕುಳ ವರದಿಗಳು, GPS ಹಂಚಿಕೆ ಮತ್ತು ಸಾಕ್ಷ್ಯ ಪೋರ್ಟಲ್ ಕುರಿತು ಸಹಾಯ ಮಾಡಬಹುದು. ಇವುಗಳಲ್ಲಿ ಒಂದರ ಬಗ್ಗೆ ಕೇಳಿ. ಭಾರತದಲ್ಲಿ ತಕ್ಷಣದ ಅಪಾಯವಿದ್ದರೆ ಸುರಕ್ಷಿತವಾಗಿದ್ದಾಗ 112ಕ್ಕೆ ಕರೆ ಮಾಡಿ.",
    },
}


def _normalize(message: str) -> str:
    normalized = unicodedata.normalize("NFKC", message).casefold()
    return re.sub(r"\s+", " ", normalized).strip()


def classify_intent(message: str) -> str | None:
    """Match a known safety topic without performing any app or emergency action."""
    normalized = _normalize(message)
    if not normalized:
        return None

    # Check immediate safety concerns first, while SOS instructions remain informational.
    for intent in ("emergency", "sos", "contacts", "travel", "harassment", "evidence", "location", "safety"):
        terms = INTENT_TERMS[intent]
        if any(term in normalized for language_terms in terms.values() for term in language_terms):
            return intent
    return None


def generate_safety_reply(message: str, language: str) -> str:
    """Return predefined guidance in the requested supported language."""
    if language not in ("en", "ta", "kn"):
        language = "en"
    intent = classify_intent(message) or "fallback"
    return RESPONSES[intent][language]
