import unittest

from app.services.chatbot_rules import classify_intent, generate_safety_reply


class SafetyChatbotRuleTests(unittest.TestCase):
    def test_supported_intents_are_matched(self):
        examples = {
            "I feel unsafe. What should I do?": "emergency",
            "How do I activate SOS?": "sos",
            "How can I manage emergency contacts?": "contacts",
            "Help me plan a safer journey.": "travel",
            "How can I report harassment?": "harassment",
            "How does the evidence portal work?": "evidence",
            "How do I share my GPS location?": "location",
            "Give me personal safety tips": "safety",
        }
        for message, expected in examples.items():
            with self.subTest(message=message):
                self.assertEqual(classify_intent(message), expected)

    def test_quick_reply_prompts_in_each_language_map_to_guidance(self):
        prompts = {
            "en": [
                "I feel unsafe. What should I do?",
                "How do I activate SOS?",
                "How can I manage emergency contacts?",
                "Help me plan a safer journey.",
                "How can I report harassment?",
                "How does the evidence portal work?",
            ],
            "ta": [
                "எனக்கு பாதுகாப்பில்லை. என்ன செய்ய வேண்டும்?",
                "SOS எச்சரிக்கையை எப்படி செயல்படுத்துவது?",
                "அவசர தொடர்புகளை எப்படி நிர்வகிப்பது?",
                "பாதுகாப்பான பயணத்தை திட்டமிட உதவுங்கள்.",
                "துன்புறுத்தலை எப்படிப் புகாரளிப்பது?",
                "ஆதார போர்டல் எப்படி செயல்படுகிறது?",
            ],
            "kn": [
                "ನನಗೆ ಸುರಕ್ಷಿತವಾಗಿಲ್ಲ. ಏನು ಮಾಡಬೇಕು?",
                "SOS ಎಚ್ಚರಿಕೆಯನ್ನು ಹೇಗೆ ಸಕ್ರಿಯಗೊಳಿಸಬೇಕು?",
                "ತುರ್ತು ಸಂಪರ್ಕಗಳನ್ನು ಹೇಗೆ ನಿರ್ವಹಿಸಬೇಕು?",
                "ಸುರಕ್ಷಿತ ಪ್ರಯಾಣ ಯೋಜಿಸಲು ಸಹಾಯ ಮಾಡಿ.",
                "ಕಿರುಕುಳವನ್ನು ಹೇಗೆ ವರದಿ ಮಾಡುವುದು?",
                "ಸಾಕ್ಷ್ಯ ಪೋರ್ಟಲ್ ಹೇಗೆ ಕೆಲಸ ಮಾಡುತ್ತದೆ?",
            ],
        }
        expected = ["emergency", "sos", "contacts", "travel", "harassment", "evidence"]
        for language, language_prompts in prompts.items():
            with self.subTest(language=language):
                self.assertEqual([classify_intent(text) for text in language_prompts], expected)

    def test_localized_responses_cover_all_supported_languages(self):
        message = "How do I activate SOS?"
        responses = {language: generate_safety_reply(message, language) for language in ("en", "ta", "kn")}
        self.assertIn("3 seconds", responses["en"])
        self.assertIn("SOS", responses["ta"])
        self.assertIn("SOS", responses["kn"])
        self.assertIn("112", generate_safety_reply("I feel unsafe", "en"))
        self.assertIn("112", generate_safety_reply("I feel unsafe", "ta"))
        self.assertIn("112", generate_safety_reply("I feel unsafe", "kn"))

    def test_sos_mention_only_returns_instructions_and_does_not_trigger_action(self):
        response = generate_safety_reply("How do I activate SOS?", "en").lower()
        self.assertIn("confirm", response)
        self.assertIn("cannot activate sos", response)

    def test_location_guidance_does_not_claim_chat_accesses_or_shares_gps(self):
        response = generate_safety_reply("How do I share my GPS location?", "en").lower()
        self.assertIn("safety map", response)
        self.assertIn("does not access or share", response)

    def test_unknown_and_blank_intents_use_fallback(self):
        self.assertIsNone(classify_intent("Tell me about astronomy"))
        self.assertIsNone(classify_intent("  "))
        for language in ("en", "ta", "kn"):
            with self.subTest(language=language):
                self.assertTrue(generate_safety_reply("Tell me about astronomy", language))


if __name__ == "__main__":
    unittest.main()
