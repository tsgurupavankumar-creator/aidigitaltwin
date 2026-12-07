import os
import sys
import unittest
from pathlib import Path
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
import server
from workflows.recommendation_graph import run_recommendation_graph


SERVICE_TOKEN = 'test-recommendation-service-token-' + 'x' * 40
NODES = [{
    'id': 'topic-123456',
    'title': 'Candidate Keys',
    'orderIndex': 0,
    'lifecycle': 'ACTIVE',
    'mastery': 20,
    'confidence': 0.8,
    'status': 'NEEDS_IMPROVEMENT',
}]


class RecommendationGraphTests(unittest.TestCase):
    def test_graph_uses_explanation_bearing_deterministic_fallback(self):
        with patch.dict(os.environ, {'AI_PROVIDER': 'openai', 'OPENAI_API_KEY': ''}):
            result = run_recommendation_graph(NODES, [], llm_enabled=True)
        self.assertIsNotNone(result)
        self.assertEqual(result['targetNodeId'], 'topic-123456')
        self.assertEqual(result['reasonCode'], 'AI_FALLBACK')
        self.assertEqual(result['source'], 'AI_FALLBACK')
        self.assertTrue(result['explanation'].strip())

    def test_endpoint_returns_fallback_and_rejects_missing_token(self):
        client = TestClient(server.app)
        with patch.dict(os.environ, {
            'INTERNAL_SERVICE_SECRET': SERVICE_TOKEN,
            'AI_PROVIDER': 'openai',
            'OPENAI_API_KEY': '',
        }):
            unauthorized = client.post('/recommendation/choose', json={'nodes': [], 'edges': []})
            self.assertEqual(unauthorized.status_code, 401)
            response = client.post(
                '/recommendation/choose',
                headers={'x-internal-service-token': SERVICE_TOKEN},
                json={'nodes': NODES, 'edges': [], 'llm_enabled': True},
            )
        self.assertEqual(response.status_code, 200)
        result = response.json()
        self.assertEqual(result['reasonCode'], 'AI_FALLBACK')
        self.assertEqual(result['source'], 'AI_FALLBACK')
        self.assertTrue(result['explanation'].strip())
