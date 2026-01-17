# filepath: server.py

import json
import asyncio
import os
import pathlib
import time
import threading
import traceback
import uuid
import shutil
import tempfile
import queue
from typing import List, Optional, Dict, Any, Union, Tuple
from flask import Flask, request, send_from_directory, jsonify, send_file, Response, stream_with_context
from flask_cors import CORS

from config.settings import settings
from app.agent.session_manager import SessionManager
from app.tool.base import BaseTool, ToolResult 
from app.api.schema import AgentEvent

# --- Tool Imports ---
from app.tool.research_agent_tool import ResearchAgentTool
from app.tool.frontend_agent_tool import FrontendAgentTool
from app.tool.data_analyst_agent_tool import DataAnalystAgentTool
from app.tool.searching_tool import SearchingTool
from app.tool.crawling_tool import CrawlingTool
from app.tool.summarizer_tool import SummarizerTool
from app.tool.image_fetcher_tool import ImageFetcherTool
from app.tool.vision_analyzer_tool import VisionAnalyzerTool
from app.tool.terminal_tool import TerminalTool
from app.tool.transcription_tool import TranscriptionTool
from app.tool.python_runner_tool import PythonRunnerTool
from app.tool.generate_latex_tool import GenerateLatexDocumentTool
from app.tool.human_interaction_tool import ConfirmWithUserTool
from app.tool.improve_python_script_tool import ImprovePythonScriptTool
from app.tool.design_presentation_blueprint_tool import DesignPresentationBlueprintTool
from app.tool.aesthetics_ppt_generator import AestheticsPPTGeneratorTool

app = Flask(__name__)
CORS(app)

def get_fresh_toolset() -> List[BaseTool]:
    return [
        ResearchAgentTool(), FrontendAgentTool(), DataAnalystAgentTool(), 
        SearchingTool(), CrawlingTool(), SummarizerTool(), ImageFetcherTool(),
        VisionAnalyzerTool(), TerminalTool(), PythonRunnerTool(),
        ImprovePythonScriptTool(), GenerateLatexDocumentTool(name="LaTeX Generator", description="Generates LaTeX documents"),
        TranscriptionTool(), DesignPresentationBlueprintTool(),
        AestheticsPPTGeneratorTool(), ConfirmWithUserTool()
    ]

def map_label_to_consensus(label: str) -> str:
    raw = label.upper()
    thinking_triggers = ["ROUTING", "STRATEGIZ", "VISION", "INTENT", "PLANNING", "OODA", "CORRECTING", "THOUGHT"]
    if any(t in raw for t in thinking_triggers): return "THINKING"
    if "TERMINAL" in raw or "EXECUTING" in raw: return "TERMINAL"
    if "CREATING" in raw or "WRITING" in raw or "PYTHON" in raw: return "WRITING"
    if "SEARCH" in raw or "CRAWL" in raw: return "SEARCH WEB"
    if "SOURCES" in raw: return "SOURCES"
    if "ERROR" in raw or "FAILED" in raw: return "ERROR"
    if "COMPLETE" in raw or "RESULT" in raw: return "COMPLETE"
    return "THINKING"

class ActiveSession:
    def __init__(self, session_id: str):
        self.session_id = session_id
        self.is_processing = False
        self.session_manager: Optional[SessionManager] = None
        self.loop: Optional[asyncio.AbstractEventLoop] = None
        
        self.sse_queue: queue.Queue = queue.Queue()
        self.message_queue: Optional[asyncio.Queue] = None
        
        self.event_history: List[dict] = []
        self.history_lock = threading.Lock()
        
        self.shutdown_event = threading.Event()
        self._worker_thread: Optional[threading.Thread] = None

    def start(self):
        if self._worker_thread and self._worker_thread.is_alive():
            return
        self._worker_thread = threading.Thread(target=self._run_agent_loop, daemon=True)
        self._worker_thread.start()

    def _run_agent_loop(self):
        # 1. Create loop and queue locally first to ensure they are not None
        new_loop = asyncio.new_event_loop()
        asyncio.set_event_loop(new_loop)
        new_queue: asyncio.Queue = asyncio.Queue()
        
        self.loop = new_loop
        self.message_queue = new_queue
        
        # 2. Use the local 'new_loop' for the callback to satisfy Pylance
        self.session_manager = SessionManager(
            available_tools=get_fresh_toolset(),
            on_event=lambda e: new_loop.create_task(self._emit_event(e))
        )

        async def worker():
            print(f"👷 [ENGINE] Worker started for {self.session_id}")
            while not self.shutdown_event.is_set():
                try:
                    # Narrow type for message_queue
                    q = self.message_queue
                    if q is None: break
                    
                    user_input = await asyncio.wait_for(q.get(), timeout=1.0)
                    self.is_processing = True
                    if self.session_manager:
                        await self.session_manager.process_message_from_api(user_input)
                except asyncio.TimeoutError: continue
                except Exception as e:
                    print(f"⚠️ Agent Error: {e}")
                    self.push_sse({"type": "error", "details": str(e)})
                finally:
                    self.is_processing = False

        new_loop.create_task(worker())
        
        try:
            while not self.shutdown_event.is_set():
                new_loop.run_until_complete(asyncio.sleep(0.5))
        finally:
            if self.session_manager:
                new_loop.run_until_complete(asyncio.to_thread(self.session_manager.close_session))
            new_loop.close()

    async def _emit_event(self, event_obj: AgentEvent):
        mapped_label = map_label_to_consensus(event_obj.label)
        payload = event_obj.model_dump()
        payload["label"] = mapped_label
        
        if self.session_manager and self.session_manager.session_context.active_plan_id:
            payload["plan_id"] = self.session_manager.session_context.active_plan_id

        self.add_to_history(payload)
        self.push_sse(payload)

    def add_to_history(self, data: dict):
        with self.history_lock:
            self.event_history.append(data)
            if len(self.event_history) > 300: self.event_history.pop(0)

    def push_sse(self, data: dict):
        if "details" in data and isinstance(data["details"], str):
            if len(data["details"]) > 8000:
                data["details"] = data["details"][:8000] + "\n\n... [Truncated for stream stability]"
        self.sse_queue.put(data)

    def stop(self):
        self.shutdown_event.set()

class SessionRegistry:
    def __init__(self):
        self._sessions: Dict[str, ActiveSession] = {}
        self._lock = threading.Lock()
    def get_or_create(self, client_id: str) -> Tuple[ActiveSession, bool]:
        with self._lock:
            if client_id in self._sessions: return self._sessions[client_id], False
            session = ActiveSession(client_id)
            session.start()
            self._sessions[client_id] = session
            return session, True
    def remove(self, client_id: str):
        with self._lock:
            session = self._sessions.pop(client_id, None)
            if session: session.stop()

SESSION_REGISTRY = SessionRegistry()

@app.route('/download/<plan_id>/<path:filename>')
def download_file(plan_id: str, filename: str):
    workspace_path = pathlib.Path(settings.BASE_DIR) / settings.PLAN_WORKSPACES_DIR / plan_id
    return send_from_directory(workspace_path, filename)

@app.route('/download_all/<plan_id>')
def download_all_files(plan_id: str):
    workspace_path = pathlib.Path(settings.BASE_DIR) / settings.PLAN_WORKSPACES_DIR / plan_id
    if not workspace_path.exists(): return jsonify({"error": "Not found"}), 404
    temp_dir = tempfile.mkdtemp()
    zip_path = shutil.make_archive(os.path.join(temp_dir, f"workspace_{plan_id}"), 'zip', workspace_path)
    return send_file(zip_path, as_attachment=True, download_name=f"{plan_id}_full_workspace.zip")

@app.route('/api/chat', methods=['POST'])
def chat():
    data = request.json
    if not data: return jsonify({"error": "No data"}), 400
    
    client_id = data.get("client_id")
    prompt = data.get("prompt")
    
    if not client_id or not prompt:
        return jsonify({"error": "client_id and prompt are required"}), 400
        
    session, _ = SESSION_REGISTRY.get_or_create(client_id)
    
    if session.is_processing:
        return jsonify({"status": "busy", "message": "Agent is already working."}), 429

    # Narrow types for Pylance
    l = session.loop
    q = session.message_queue
    if l and q:
        l.call_soon_threadsafe(q.put_nowait, prompt)
        return jsonify({"status": "queued", "client_id": client_id})
    
    return jsonify({"error": "Session initialization failed"}), 500

@app.route('/api/stream/<client_id>')
def stream(client_id: str):
    session, _ = SESSION_REGISTRY.get_or_create(client_id)

    def event_generator():
        # 1. Catch-Up Phase
        with session.history_lock:
            for event in session.event_history:
                yield f"data: {json.dumps(event)}\n\n"

        # 2. Live Phase
        while not session.shutdown_event.is_set():
            try:
                data = session.sse_queue.get(timeout=20)
                yield f"data: {json.dumps(data)}\n\n"
            except queue.Empty:
                yield ": heartbeat\n\n"
            except Exception:
                break
                
    # Use stream_with_context as a wrapper around the generator call
    return Response(stream_with_context(event_generator()), mimetype='text/event-stream')

if __name__ == '__main__':
    app.run(host='0.0.0.0', port=8000, threaded=True)












eventSource.onmessage = (e) => {
                // Ignore empty heartbeats (browsers usually do this automatically for ":" lines)
                if (!e.data || e.data === 'heartbeat') return;

                const data = JSON.parse(e.data);

                // Capture planId for downloads
                if (data.plan_id) planId = data.plan_id;

                // Artifact Detection
                if (data.type === 'artifact' || (data.details && /\.(html|pdf|md|png|jpg|csv)/.test(data.details))) {
                    const pathMatch = data.details.match(/[a-zA-Z0-9_\-\/]+\.(html|pdf|md|png|jpg|csv)/);
                    if (pathMatch && planId) {
                        const path = pathMatch[0];
                        const linkId = `art-${path.replace(/[\/\.]/g, '-')}`;
                        if (!document.getElementById(linkId)) {
                            const link = document.createElement('a');
                            link.id = linkId;
                            link.href = `http://localhost:8000/download/${planId}/${path}`;
                            link.target = "_blank";
                            link.className = "block p-2 bg-slate-900 mb-2 border border-slate-700 rounded text-xs text-sky-400 hover:bg-sky-900 hover:border-sky-500 transition-all";
                            link.innerText = `📄 ${path}`;
                            document.getElementById('artifacts').prepend(link);
                        }
                    }
                }


abe aise karsakte ho tum artifact detection and download