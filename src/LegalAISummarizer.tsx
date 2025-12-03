import React, { useState, useEffect } from 'react';
import { AlertCircle, Scale, Send, Loader2, CheckCircle, BarChart3, PieChart, TrendingUp, Calendar, FileText, RefreshCw } from 'lucide-react';

export default function LegalAISummarizer() {
  const [userProblem, setUserProblem] = useState('');
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState(null);
  const [error, setError] = useState('');
  const [sessionId] = useState(() => `session_${Date.now()}`);
  const [activeTab, setActiveTab] = useState('analyzer');
  const [history, setHistory] = useState([]);

  // Load history from memory on mount
  useEffect(() => {
    const stored = JSON.parse(localStorage.getItem('legalHistory') || '[]');
    setHistory(stored);
  }, []);

  // Save to localStorage (acts as our database)
  const saveToHistory = (data) => {
    const newEntry = {
      id: Date.now(),
      timestamp: new Date().toISOString(),
      user_query: data.user_query,
      category: data.category,
      state: data.state,
      law_sections: data.law_sections,
      ai_response: data.ai_response,
      agent_name: data.agent_name,
      confidence_score: parseFloat(data.confidence_score),
      session_id: data.session_id
    };

    const updated = [...history, newEntry];
    setHistory(updated);
    localStorage.setItem('legalHistory', JSON.stringify(updated));
    
    // Also save to Google Sheets
    saveToGoogleSheet(newEntry);
  };

  // Google Sheets Integration using Apps Script
  const saveToGoogleSheet = async (data) => {
    const APPS_SCRIPT_URL = 'https://script.google.com/macros/s/AKfycbxOg9XacaW5x-XkNwTvhwjCxDyofg8ppmqoVPnrV-uLILfhoSuc_Go3A6oL2lFQ18qr/exec';
    
    console.log('📤 Syncing to Google Sheets...');
    
    try {
      const response = await fetch(APPS_SCRIPT_URL, {
        redirect: 'follow',
        method: 'POST',
        headers: {
          'Content-Type': 'text/plain',
        },
        body: JSON.stringify({
          timestamp: data.timestamp,
          user_query: data.user_query,
          category: data.category,
          state: data.state,
          law_sections: data.law_sections,
          ai_response: data.ai_response,
          agent_name: data.agent_name,
          confidence_score: data.confidence_score,
          session_id: data.session_id
        })
      });
      
      const result = await response.text();
      console.log('✅ Google Sheets Response:', result);
      console.log('✅ Data successfully synced to Google Sheets!');
      
      return true;
    } catch (err) {
      console.error('❌ Google Sheets sync failed:', err);
      console.error('Error details:', err.message);
      return false;
    }
  };

  // Calculate dashboard statistics
  const getDashboardStats = () => {
    if (history.length === 0) return null;

    const categoryCount = {};
    const stateCount = {};
    let totalConfidence = 0;

    history.forEach(item => {
      categoryCount[item.category] = (categoryCount[item.category] || 0) + 1;
      stateCount[item.state] = (stateCount[item.state] || 0) + 1;
      totalConfidence += item.confidence_score;
    });

    return {
      totalQueries: history.length,
      categoryCount,
      stateCount,
      avgConfidence: totalConfidence / history.length,
      recentQueries: history.slice(-5).reverse()
    };
  };

  const callOllamaAPI = async (prompt) => {
    const systemPrompt = `You are a Legal AI Assistant.

You must respond only in JSON following the exact structure below.
Do NOT include explanations, markdown, comments, or any text outside the JSON.

{
  "summary": "",
  "law_sections": [],
  "state": "",
  "category": "",
  "confidence_score": 0,
  "reference_link": []
}

Mandatory Rules:
1. summary: Must be 4-6 lines giving clear legal interpretation of the user's issue. Include the legal problem, implications, risks, legal position under Indian law, and a practical next step.

2. law_sections: Must list only relevant IPC, CrPC, Evidence Act, or Indian legal provisions as an array of strings.

3. state: Extract the state if user mentions it. If not mentioned, randomly select from: Maharashtra, Karnataka, Delhi, Gujarat, Tamil Nadu, Rajasthan.

4. category: Must be exactly one of: "criminal", "civil", "property", "family", "contract", "other"

5. confidence_score: A float between 0 and 1 representing certainty of legal analysis.

6. reference_link: Must be an array of 2-3 valid https:// URLs from credible legal sources like Indian Kanoon, Ministry of Home Affairs, Law Ministry, Bar Council of India.`;

    try {
      const response = await fetch('http://localhost:11434/api/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'llama3.2:3b',
          prompt: `${systemPrompt}\n\nUser Problem: ${prompt}\n\nRespond with valid JSON only:`,
          stream: false,
          format: 'json'
        })
      });

      if (!response.ok) {
        throw new Error('Ollama API request failed. Make sure Ollama is running on port 11434');
      }

      const data = await response.json();
      return data.response;
    } catch (err) {
      throw new Error(`Ollama error: ${err.message}`);
    }
  };

  const parseAIResponse = (output) => {
    let parsed = {
      summary: "",
      law_sections: [],
      state: "",
      category: "other",
      confidence_score: 0,
      reference_link: []
    };

    try {
      if (typeof output === 'string') {
        let cleaned = output.trim();
        cleaned = cleaned.replace(/```json\s*/g, '');
        cleaned = cleaned.replace(/```\s*/g, '');
        
        const jsonMatch = cleaned.match(/\{[\s\S]*\}/);
        if (jsonMatch) {
          cleaned = jsonMatch[0];
        }
        
        parsed = JSON.parse(cleaned);
      } else if (typeof output === 'object' && output !== null) {
        parsed = output;
      }
    } catch (err) {
      console.error('Parse error:', err);
      parsed.summary = output.substring(0, 500);
      parsed.confidence_score = 0.3;
    }

    const validCategories = ["criminal", "civil", "property", "family", "contract", "other"];
    const category = String(parsed.category || "other").toLowerCase().split(/[\s,]+/)[0].trim();
    
    return {
      summary: String(parsed.summary || "No summary available").trim(),
      law_sections: Array.isArray(parsed.law_sections) ? parsed.law_sections : [],
      state: String(parsed.state || "").trim(),
      category: validCategories.includes(category) ? category : "other",
      confidence_score: Math.min(Math.max(parseFloat(parsed.confidence_score) || 0, 0), 1),
      reference_links: Array.isArray(parsed.reference_link) ? parsed.reference_link : []
    };
  };

  const handleSubmit = async () => {
    if (!userProblem.trim()) {
      setError('Please enter a legal problem');
      return;
    }

    setLoading(true);
    setError('');
    setResult(null);

    try {
      const aiResponse = await callOllamaAPI(userProblem);
      const parsedResult = parseAIResponse(aiResponse);
      
      setResult(parsedResult);

      // Save to history
      saveToHistory({
        user_query: userProblem,
        category: parsedResult.category,
        state: parsedResult.state,
        law_sections: parsedResult.law_sections.join(', '),
        ai_response: parsedResult.summary,
        agent_name: 'Legal Summarizer Agent',
        confidence_score: parsedResult.confidence_score.toFixed(2),
        session_id: sessionId
      });

    } catch (err) {
      setError(err.message || 'Failed to process request');
    } finally {
      setLoading(false);
    }
  };

  const handleKeyPress = (e) => {
    if (e.key === 'Enter' && e.ctrlKey) {
      handleSubmit();
    }
  };

  const clearHistory = () => {
    if (confirm('Are you sure you want to clear all history?')) {
      setHistory([]);
      localStorage.removeItem('legalHistory');
    }
  };

  const stats = getDashboardStats();

  return (
    <div className="min-h-screen bg-gradient-to-br from-slate-900 via-blue-900 to-slate-900 p-4">
      <div className="max-w-6xl mx-auto py-8">
        <div className="bg-white rounded-2xl shadow-2xl overflow-hidden">
          <div className="bg-gradient-to-r from-blue-600 to-blue-800 p-6">
            <div className="flex items-center justify-between">
              <div>
                <div className="flex items-center gap-3">
                  <Scale className="w-8 h-8 text-white" />
                  <h1 className="text-3xl font-bold text-white">AI Legal Summarizer</h1>
                </div>
                <p className="text-blue-100 mt-2">Powered by Ollama Llama 3.2</p>
              </div>
              {history.length > 0 && (
                <div className="text-white text-right">
                  <p className="text-sm text-blue-100">Total Cases</p>
                  <p className="text-3xl font-bold">{history.length}</p>
                </div>
              )}
            </div>
          </div>

          {/* Tab Navigation */}
          <div className="border-b border-gray-200 bg-gray-50">
            <div className="flex">
              <button
                onClick={() => setActiveTab('analyzer')}
                className={`flex-1 py-4 px-6 font-medium transition-colors flex items-center justify-center gap-2 ${
                  activeTab === 'analyzer'
                    ? 'bg-white text-blue-600 border-b-2 border-blue-600'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <FileText className="w-5 h-5" />
                Analyzer
              </button>
              <button
                onClick={() => setActiveTab('dashboard')}
                className={`flex-1 py-4 px-6 font-medium transition-colors flex items-center justify-center gap-2 ${
                  activeTab === 'dashboard'
                    ? 'bg-white text-blue-600 border-b-2 border-blue-600'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                <BarChart3 className="w-5 h-5" />
                Dashboard
                {history.length > 0 && (
                  <span className="bg-blue-500 text-white text-xs px-2 py-1 rounded-full">
                    {history.length}
                  </span>
                )}
              </button>
            </div>
          </div>

          {/* Analyzer Tab */}
          {activeTab === 'analyzer' && (
            <div className="p-6">
              <div className="space-y-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 mb-2">
                    Describe Your Legal Problem
                  </label>
                  <textarea
                    value={userProblem}
                    onChange={(e) => setUserProblem(e.target.value)}
                    onKeyDown={handleKeyPress}
                    placeholder="Example: My landlord is refusing to return my security deposit after I vacated the property..."
                    className="w-full h-32 p-4 border border-gray-300 rounded-lg focus:ring-2 focus:ring-blue-500 focus:border-transparent resize-none"
                    disabled={loading}
                  />
                  <p className="text-xs text-gray-500 mt-1">Press Ctrl+Enter to submit</p>
                </div>

                {error && (
                  <div className="flex items-center gap-2 p-4 bg-red-50 border border-red-200 rounded-lg text-red-700">
                    <AlertCircle className="w-5 h-5 flex-shrink-0" />
                    <span>{error}</span>
                  </div>
                )}

                <button
                  onClick={handleSubmit}
                  disabled={loading || !userProblem.trim()}
                  className="w-full bg-blue-600 hover:bg-blue-700 disabled:bg-gray-400 text-white font-semibold py-3 px-6 rounded-lg transition-colors flex items-center justify-center gap-2"
                >
                  {loading ? (
                    <>
                      <Loader2 className="w-5 h-5 animate-spin" />
                      Analyzing...
                    </>
                  ) : (
                    <>
                      <Send className="w-5 h-5" />
                      Analyze Legal Problem
                    </>
                  )}
                </button>
              </div>

              {result && (
                <div className="mt-8 space-y-6">
                  <div className="border-t pt-6">
                    <h2 className="text-xl font-bold text-gray-900 mb-4 flex items-center gap-2">
                      <CheckCircle className="w-6 h-6 text-green-600" />
                      Legal Analysis
                    </h2>

                    <div className="bg-blue-50 p-4 rounded-lg mb-4">
                      <h3 className="font-semibold text-gray-900 mb-2">Summary</h3>
                      <p className="text-gray-700 leading-relaxed">{result.summary}</p>
                    </div>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mb-4">
                      <div className="bg-gray-50 p-4 rounded-lg">
                        <h3 className="font-semibold text-gray-900 mb-2">Category</h3>
                        <span className="inline-block px-3 py-1 bg-blue-600 text-white rounded-full text-sm capitalize">
                          {result.category}
                        </span>
                      </div>

                      <div className="bg-gray-50 p-4 rounded-lg">
                        <h3 className="font-semibold text-gray-900 mb-2">State</h3>
                        <p className="text-gray-700">{result.state || 'Not specified'}</p>
                      </div>
                    </div>

                    {result.law_sections.length > 0 && (
                      <div className="bg-amber-50 p-4 rounded-lg mb-4">
                        <h3 className="font-semibold text-gray-900 mb-2">Relevant Law Sections</h3>
                        <div className="flex flex-wrap gap-2">
                          {result.law_sections.map((section, idx) => (
                            <span key={idx} className="px-3 py-1 bg-amber-200 text-amber-900 rounded-full text-sm">
                              {section}
                            </span>
                          ))}
                        </div>
                      </div>
                    )}

                    <div className="bg-gray-50 p-4 rounded-lg mb-4">
                      <h3 className="font-semibold text-gray-900 mb-2">Confidence Score</h3>
                      <div className="flex items-center gap-3">
                        <div className="flex-1 bg-gray-200 rounded-full h-3">
                          <div 
                            className="bg-green-600 h-3 rounded-full transition-all"
                            style={{ width: `${result.confidence_score * 100}%` }}
                          />
                        </div>
                        <span className="font-semibold text-gray-900">
                          {(result.confidence_score * 100).toFixed(0)}%
                        </span>
                      </div>
                    </div>

                    {result.reference_links.length > 0 && (
                      <div className="bg-gray-50 p-4 rounded-lg">
                        <h3 className="font-semibold text-gray-900 mb-2">Reference Links</h3>
                        <ul className="space-y-2">
                          {result.reference_links.map((link, idx) => (
                            <li key={idx}>
                              <a 
                                href={link} 
                                target="_blank" 
                                rel="noopener noreferrer"
                                className="text-blue-600 hover:underline break-all"
                              >
                                {link}
                              </a>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* Dashboard Tab */}
          {activeTab === 'dashboard' && (
            <div className="p-6">
              {stats ? (
                <div className="space-y-6">
                  <div className="flex justify-between items-center">
                    <h2 className="text-2xl font-bold text-gray-900">Analytics Dashboard</h2>
                    <button
                      onClick={clearHistory}
                      className="text-red-600 hover:text-red-700 text-sm flex items-center gap-2"
                    >
                      <RefreshCw className="w-4 h-4" />
                      Clear History
                    </button>
                  </div>

                  {/* Stats Overview */}
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="bg-gradient-to-br from-blue-500 to-blue-600 p-6 rounded-lg text-white">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-blue-100 text-sm">Total Queries</p>
                          <p className="text-3xl font-bold mt-1">{stats.totalQueries}</p>
                        </div>
                        <TrendingUp className="w-12 h-12 opacity-50" />
                      </div>
                    </div>

                    <div className="bg-gradient-to-br from-green-500 to-green-600 p-6 rounded-lg text-white">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-green-100 text-sm">Avg Confidence</p>
                          <p className="text-3xl font-bold mt-1">
                            {(stats.avgConfidence * 100).toFixed(0)}%
                          </p>
                        </div>
                        <CheckCircle className="w-12 h-12 opacity-50" />
                      </div>
                    </div>

                    <div className="bg-gradient-to-br from-purple-500 to-purple-600 p-6 rounded-lg text-white">
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-purple-100 text-sm">Categories</p>
                          <p className="text-3xl font-bold mt-1">
                            {Object.keys(stats.categoryCount).length}
                          </p>
                        </div>
                        <PieChart className="w-12 h-12 opacity-50" />
                      </div>
                    </div>
                  </div>

                  {/* Category Breakdown */}
                  <div className="bg-white border border-gray-200 rounded-lg p-6">
                    <h3 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2">
                      <BarChart3 className="w-5 h-5" />
                      Cases by Category
                    </h3>
                    <div className="space-y-3">
                      {Object.entries(stats.categoryCount)
                        .sort((a, b) => b[1] - a[1])
                        .map(([category, count]) => (
                          <div key={category}>
                            <div className="flex justify-between text-sm mb-1">
                              <span className="capitalize font-medium">{category}</span>
                              <span className="text-gray-600">{count} cases</span>
                            </div>
                            <div className="w-full bg-gray-200 rounded-full h-2">
                              <div
                                className="bg-blue-600 h-2 rounded-full"
                                style={{
                                  width: `${(count / stats.totalQueries) * 100}%`
                                }}
                              />
                            </div>
                          </div>
                        ))}
                    </div>
                  </div>

                  {/* State Distribution */}
                  <div className="bg-white border border-gray-200 rounded-lg p-6">
                    <h3 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2">
                      <PieChart className="w-5 h-5" />
                      Cases by State
                    </h3>
                    <div className="grid grid-cols-2 md:grid-cols-3 gap-3">
                      {Object.entries(stats.stateCount)
                        .sort((a, b) => b[1] - a[1])
                        .map(([state, count]) => (
                          <div key={state} className="bg-gray-50 p-3 rounded-lg">
                            <p className="font-medium text-gray-900">{state}</p>
                            <p className="text-2xl font-bold text-blue-600">{count}</p>
                          </div>
                        ))}
                    </div>
                  </div>

                  {/* Recent Queries */}
                  <div className="bg-white border border-gray-200 rounded-lg p-6">
                    <h3 className="text-lg font-bold text-gray-900 mb-4 flex items-center gap-2">
                      <Calendar className="w-5 h-5" />
                      Recent Queries
                    </h3>
                    <div className="space-y-4">
                      {stats.recentQueries.map((query, idx) => (
                        <div key={query.id} className="border-l-4 border-blue-500 pl-4 py-2">
                          <div className="flex justify-between items-start mb-2">
                            <span className="inline-block px-2 py-1 bg-blue-100 text-blue-800 rounded text-xs font-medium capitalize">
                              {query.category}
                            </span>
                            <span className="text-xs text-gray-500">
                              {new Date(query.timestamp).toLocaleString()}
                            </span>
                          </div>
                          <p className="text-sm text-gray-700 line-clamp-2">{query.user_query}</p>
                          <div className="mt-2 flex items-center gap-4 text-xs text-gray-500">
                            <span>State: {query.state || 'N/A'}</span>
                            <span>Confidence: {(query.confidence_score * 100).toFixed(0)}%</span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              ) : (
                <div className="text-center py-12">
                  <BarChart3 className="w-16 h-16 text-gray-300 mx-auto mb-4" />
                  <p className="text-gray-600 mb-4">No data available yet. Start analyzing legal cases!</p>
                  <button
                    onClick={() => setActiveTab('analyzer')}
                    className="bg-blue-600 text-white px-6 py-2 rounded-lg hover:bg-blue-700"
                  >
                    Go to Analyzer
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        <div className="mt-6 text-center text-white text-sm">
          <p>⚠️ This is an AI-powered tool. Please consult a legal professional for official advice.</p>
          <p className="mt-2">Session ID: {sessionId}</p>
        </div>
      </div>
    </div>
  );
}