const API_PROVIDERS = {
  groq: {
    url: "https://api.groq.com/openai/v1/chat/completions",
    getHeaders: (apiKey) => ({
      "Content-Type": "application/json",
      "Authorization": `Bearer ${apiKey}`
    }),
    formatRequest: (prompt) => ({
      model: "llama-3.3-70b-versatile",
      messages: [{ role: "user", content: prompt }],
      temperature: 0.1,
      max_tokens: 600
    }),
    parseResponse: (data) => data.choices[0].message.content
  }
};

const API_KEY = process.env.REACT_APP_GROQ_API_KEY || '';
const PROVIDER = API_PROVIDERS.groq;

export const atomizeClaims = async (generatedText) => {
  if (!generatedText || generatedText.trim().length === 0) {
    throw new Error('Generated text is empty');
  }

  const claims = generatedText.split(/[.!?]+/)
    .filter(s => s.trim())
    .map((claim, i) => ({ id: i + 1, claim: claim.trim() }));

  if (claims.length === 0) {
    throw new Error('No claims could be extracted from the text');
  }

  console.log(`Extracted ${claims.length} claims`);
  return claims;
};

export const verifyText = async (generatedText, sourceText) => {
  if (!generatedText || !sourceText) {
    throw new Error('Both generated text and source text are required');
  }

  if (!API_KEY || API_KEY === '') {
    throw new Error('API key not configured. Please set REACT_APP_GROQ_API_KEY in .env file');
  }

  const atomicClaims = await atomizeClaims(generatedText);

  console.log(`Verifying ${atomicClaims.length} claims...`);

  const verificationPromises = atomicClaims.map(async ({ id, claim }) => {
    if (!claim.trim()) {
      return {
        id, sentence: claim, status: 'unverifiable', confidence: 0,
        evidence: '', explanation: 'Empty claim', correction: '', sourceLocation: ''
      };
    }

    try {
      let relevantSource = sourceText;

      if (sourceText.length > 3000) {
        const claimWords = claim.toLowerCase().split(/\s+/).filter(w => w.length > 3);
        let bestMatch = '';
        let maxScore = 0;

        const chunks = [];
        const chunkSize = 1000;
        for (let i = 0; i < sourceText.length; i += chunkSize) {
          chunks.push(sourceText.substring(i, i + chunkSize + 200));
        }

        chunks.forEach(chunk => {
          const chunkLower = chunk.toLowerCase();
          const score = claimWords.filter(word => chunkLower.includes(word)).length;
          if (score > maxScore) {
            maxScore = score;
            bestMatch = chunk;
          }
        });

        relevantSource = bestMatch || sourceText.substring(0, 3000);
      }

      const truncatedSource = relevantSource.length > 3000
        ? relevantSource.substring(0, 3000) + '...'
        : relevantSource;

      const prompt = `Compare claim to source. Respond ONLY with JSON:

CLAIM: "${claim}"
SOURCE: ${truncatedSource}

JSON format:
{"status":"supported","confidence":0.9,"evidence":"quote","explanation":"reason","correction":"","sourceLocation":"location"}

Status must be: supported, contradicted, or unverifiable`;

      const response = await fetch(PROVIDER.url, {
        method: "POST",
        headers: PROVIDER.getHeaders(API_KEY),
        body: JSON.stringify(PROVIDER.formatRequest(prompt))
      });

      if (!response.ok) {
        const errorText = await response.text();
        console.error(`API Error ${response.status}:`, errorText);
        throw new Error(`API ${response.status}`);
      }

      const data = await response.json();
      let text = PROVIDER.parseResponse(data);

      text = text.replace(/```json/g, '').replace(/```/g, '').trim();
      const jsonMatch = text.match(/\{[\s\S]*\}/);
      if (jsonMatch) {
        text = jsonMatch[0];
      }

      const result = JSON.parse(text);

      if (!result.status || !['supported', 'contradicted', 'unverifiable'].includes(result.status)) {
        throw new Error('Invalid status');
      }

      return {
        id,
        sentence: claim,
        status: result.status,
        confidence: result.confidence || 0.5,
        evidence: result.evidence || '',
        explanation: result.explanation || 'No explanation',
        correction: result.correction || '',
        sourceLocation: result.sourceLocation || ''
      };
    } catch (error) {
      console.error(`Claim ${id} failed:`, error.message);
      return {
        id, sentence: claim, status: 'unverifiable', confidence: 0,
        evidence: '',
        explanation: `Error: ${error.message}`,
        correction: '',
        sourceLocation: ''
      };
    }
  });

  const verifications = await Promise.all(verificationPromises);
  return verifications;
};

export const calculateTrustScore = (verifications) => {
  if (verifications.length === 0) return 0;

  let score = 0;
  verifications.forEach(v => {
    if (v.status === 'supported') score += 1.0;
    else if (v.status === 'unverifiable') score += 0.3;
    else if (v.status === 'contradicted') score -= 1.0;
  });

  const max = verifications.length * 1.0;
  const min = verifications.length * -1.0;
  const normalized = ((score - min) / (max - min)) * 100;

  return Math.max(0, Math.min(100, Math.round(normalized)));
};

export const getStatistics = (verifications) => ({
  supported: verifications.filter(v => v.status === 'supported').length,
  contradicted: verifications.filter(v => v.status === 'contradicted').length,
  unverifiable: verifications.filter(v => v.status === 'unverifiable').length,
  total: verifications.length
});

export const getMetrics = (verifications) => {
  const stats = getStatistics(verifications);
  return {
    ...stats,
    accuracyRate: stats.total > 0 ? ((stats.supported / stats.total) * 100).toFixed(1) : 0,
    hallucinationRate: stats.total > 0 ? ((stats.contradicted / stats.total) * 100).toFixed(1) : 0,
    uncertaintyRate: stats.total > 0 ? ((stats.unverifiable / stats.total) * 100).toFixed(1) : 0,
    avgConfidence: verifications.length > 0
      ? (verifications.reduce((sum, v) => sum + v.confidence, 0) / verifications.length * 100).toFixed(1)
      : 0
  };
};
