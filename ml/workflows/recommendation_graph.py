import json
import logging
import os
from typing import TypedDict

from langgraph.graph import END, START, StateGraph

logger = logging.getLogger(__name__)


class RecommendationState(TypedDict):
    nodes: list[dict]
    edges: list[dict]
    llm_enabled: bool
    recommendation: dict | None
    use_ai: bool
    used_ai: bool
    error: str | None


REASON_CODES = {'PREREQUISITE_GAP', 'LOW_MASTERY', 'NEXT_UNSTARTED', 'REVISION'}


def choose_deterministic(nodes: list[dict], edges: list[dict]) -> dict | None:
    active = sorted(
        (node for node in nodes if node.get('lifecycle') == 'ACTIVE'),
        key=lambda node: node['orderIndex'],
    )
    if not active:
        return None
    by_id = {node['id']: node for node in active}

    for target in active:
        prerequisites = sorted(
            (
                by_id[edge['sourceNodeId']]
                for edge in edges
                if edge.get('targetNodeId') == target['id']
                and edge.get('type') == 'REQUIRED'
                and edge.get('sourceNodeId') in by_id
            ),
            key=lambda node: node['orderIndex'],
        )
        weak = next((node for node in prerequisites if (node.get('mastery') or 0) < 80), None)
        if weak and target.get('status') != 'NOT_ASSESSED':
            return {
                'targetNodeId': weak['id'],
                'reasonCode': 'PREREQUISITE_GAP',
                'prerequisiteChain': [weak['id'], target['id']],
                'explanation': f"Review {weak['title']} before {target['title']}; its current evidence shows a prerequisite gap.",
            }

    weak = next(
        (
            node for node in active
            if node.get('mastery') is not None
            and node['mastery'] < 60
            and node.get('status') != 'NOT_ASSESSED'
        ),
        None,
    )
    if weak:
        return {
            'targetNodeId': weak['id'],
            'reasonCode': 'LOW_MASTERY',
            'prerequisiteChain': [],
            'explanation': f"Revisit {weak['title']}; recent evidence indicates this concept needs improvement.",
        }

    unstarted = next(
        (node for node in active if node.get('status') in {'NOT_ASSESSED', 'NOT_STARTED'}),
        None,
    )
    if unstarted:
        return {
            'targetNodeId': unstarted['id'],
            'reasonCode': 'NEXT_UNSTARTED',
            'prerequisiteChain': [],
            'explanation': f"Start {unstarted['title']}; it is the next active concept without assessment evidence.",
        }

    revision = min(active, key=lambda node: node.get('mastery') or 0)
    return {
        'targetNodeId': revision['id'],
        'reasonCode': 'REVISION',
        'prerequisiteChain': [],
        'explanation': f"Review {revision['title']}; it is currently the least-proven active concept.",
    }


def route_recommendation(state: RecommendationState) -> dict:
    configured = bool(
        os.getenv('GROQ_API_KEY') if os.getenv('AI_PROVIDER', 'groq').strip().lower() == 'groq'
        else os.getenv('OPENAI_API_KEY')
    )
    return {'use_ai': state['llm_enabled'] and configured}


def deterministic_node(state: RecommendationState) -> dict:
    recommendation = choose_deterministic(state['nodes'], state['edges'])
    if recommendation:
        recommendation['reasonCode'] = 'AI_FALLBACK'
    return {'recommendation': recommendation, 'used_ai': False}


def explanation_node(state: RecommendationState) -> dict:
    recommendation = choose_deterministic(state['nodes'], state['edges'])
    if not recommendation:
        return {'recommendation': None, 'used_ai': False}

    try:
        from openai import OpenAI

        provider = os.getenv('AI_PROVIDER', 'groq').strip().lower()
        if provider == 'groq':
            key = os.getenv('GROQ_API_KEY')
            if not key:
                raise RuntimeError('Groq is not configured')
            client = OpenAI(api_key=key, base_url='https://api.groq.com/openai/v1', timeout=12, max_retries=0)
            model = os.getenv('GROQ_MODEL', 'openai/gpt-oss-20b')
        elif provider == 'openai':
            key = os.getenv('OPENAI_API_KEY')
            if not key:
                raise RuntimeError('OpenAI is not configured')
            client = OpenAI(api_key=key, timeout=12, max_retries=0)
            model = os.getenv('OPENAI_MODEL', 'gpt-4o-mini')
        else:
            raise RuntimeError('Unsupported AI provider')

        target = next(node for node in state['nodes'] if node['id'] == recommendation['targetNodeId'])
        output = client.chat.completions.create(
            model=model,
            temperature=0.1,
            response_format={'type': 'json_object'},
            messages=[
                {
                    'role': 'system',
                    'content': (
                        'Write a concise, student-friendly explanation for the supplied fixed recommendation. '
                        'Return only JSON with one string field explanation, 1-500 characters. '
                        'Do not change the target concept or invent evidence.'
                    ),
                },
                {
                    'role': 'user',
                    'content': json.dumps({
                        'target': {
                            'title': target['title'],
                            'mastery': target.get('mastery'),
                            'confidence': target.get('confidence'),
                            'status': target.get('status'),
                        },
                        'reasonCode': recommendation['reasonCode'],
                        'ruleExplanation': recommendation['explanation'],
                    }),
                },
            ],
        )
        response = json.loads(output.choices[0].message.content or '{}')
        explanation = response.get('explanation')
        if not isinstance(explanation, str) or not 1 <= len(explanation.strip()) <= 500:
            raise ValueError('Invalid recommendation explanation')
        recommendation['explanation'] = explanation.strip()
        return {'recommendation': recommendation, 'used_ai': True}
    except Exception as error:
        logger.warning('LLM recommendation explanation failed; using deterministic rule (%s)', type(error).__name__)
        return {'recommendation': None, 'used_ai': False, 'error': type(error).__name__}


def use_fallback(state: RecommendationState) -> str:
    return 'done' if state.get('recommendation') else 'fallback'


def build_recommendation_graph():
    graph = StateGraph(RecommendationState)
    graph.add_node('route', route_recommendation)
    graph.add_node('explain', explanation_node)
    graph.add_node('fallback', deterministic_node)
    graph.add_edge(START, 'route')
    graph.add_conditional_edges('route', lambda state: 'explain' if state['use_ai'] else 'fallback', {
        'explain': 'explain',
        'fallback': 'fallback',
    })
    graph.add_conditional_edges('explain', use_fallback, {'done': END, 'fallback': 'fallback'})
    graph.add_edge('fallback', END)
    return graph.compile()


def run_recommendation_graph(nodes: list[dict], edges: list[dict], llm_enabled: bool) -> dict | None:
    result = build_recommendation_graph().invoke({
        'nodes': nodes,
        'edges': edges,
        'llm_enabled': llm_enabled,
        'recommendation': None,
        'use_ai': False,
        'used_ai': False,
        'error': None,
    })
    recommendation = result.get('recommendation')
    if recommendation:
        return {**recommendation, 'source': 'LANGGRAPH' if result.get('used_ai') else 'AI_FALLBACK'}
    return None
