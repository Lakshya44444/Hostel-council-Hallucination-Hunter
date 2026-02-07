import React from 'react';
import { CheckCircle, XCircle, AlertCircle, Loader2, FileText, Activity, CheckCheck } from 'lucide-react';

export const TrustScorePanel = ({ score, stats, metrics }) => (
  <div style={{
    background: 'rgba(30, 41, 59, 0.5)',
    border: '1px solid rgba(148, 163, 184, 0.2)',
    borderRadius: '12px',
    padding: '1.5rem',
    marginBottom: '2rem'
  }}>
    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '1rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <Activity size={20} color="#3b82f6" />
        <h3 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 600 }}>Document Trust Score</h3>
      </div>
      <div style={{
        fontSize: '2rem',
        fontWeight: 700,
        color: score >= 80 ? '#10b981' : score >= 50 ? '#f59e0b' : '#ef4444'
      }}>
        {score}%
      </div>
    </div>

    <div style={{
      background: 'rgba(15, 23, 42, 0.5)',
      height: '12px',
      borderRadius: '6px',
      overflow: 'hidden',
      marginBottom: '1rem',
      border: '1px solid rgba(148, 163, 184, 0.1)'
    }}>
      <div style={{
        width: `${score}%`,
        height: '100%',
        background: score >= 80
          ? 'linear-gradient(90deg, #10b981 0%, #059669 100%)'
          : score >= 50
            ? 'linear-gradient(90deg, #f59e0b 0%, #d97706 100%)'
            : 'linear-gradient(90deg, #ef4444 0%, #dc2626 100%)',
        transition: 'width 1s ease',
        boxShadow: '0 0 10px rgba(59, 130, 246, 0.5)'
      }} />
    </div>

    <div style={{ display: 'flex', gap: '2rem', fontSize: '0.875rem', marginBottom: '1rem' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <CheckCircle size={16} color="#10b981" />
        <span><strong>{stats.supported}</strong> Supported</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <XCircle size={16} color="#ef4444" />
        <span><strong>{stats.contradicted}</strong> Hallucinations</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}>
        <AlertCircle size={16} color="#f59e0b" />
        <span><strong>{stats.unverifiable}</strong> Unverifiable</span>
      </div>
    </div>

    {metrics && (
      <div style={{
        display: 'grid',
        gridTemplateColumns: 'repeat(4, 1fr)',
        gap: '1rem',
        paddingTop: '1rem',
        borderTop: '1px solid rgba(148, 163, 184, 0.1)'
      }}>
        <MetricCard label="Accuracy" value={`${metrics.accuracyRate}%`} />
        <MetricCard label="Hallucination Rate" value={`${metrics.hallucinationRate}%`} />
        <MetricCard label="Uncertainty" value={`${metrics.uncertaintyRate}%`} />
        <MetricCard label="Avg Confidence" value={`${metrics.avgConfidence}%`} />
      </div>
    )}
  </div>
);

const MetricCard = ({ label, value }) => (
  <div style={{ textAlign: 'center' }}>
    <div style={{ fontSize: '0.75rem', color: '#94a3b8', marginBottom: '0.25rem' }}>{label}</div>
    <div style={{ fontSize: '1rem', fontWeight: 600, color: '#e2e8f0' }}>{value}</div>
  </div>
);

export const AnnotatedText = ({ verifications, selectedIndex, onSelect }) => (
  <div>
    <div style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', marginBottom: '1rem' }}>
      <FileText size={20} color="#3b82f6" />
      <h3 style={{ margin: 0, fontSize: '1.125rem', fontWeight: 600 }}>
        Annotated Output
      </h3>
    </div>
    <div style={{
      background: 'rgba(30, 41, 59, 0.5)',
      border: '1px solid rgba(148, 163, 184, 0.2)',
      borderRadius: '8px',
      padding: '1.5rem',
      minHeight: '400px',
      maxHeight: '600px',
      overflowY: 'auto'
    }}>
      {verifications.length === 0 ? (
        <div style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          height: '100%',
          color: '#64748b',
          fontSize: '0.875rem'
        }}>
          Verified claims will appear here with color-coded annotations
        </div>
      ) : (
        verifications.map((v, i) => (
          <div
            key={i}
            onClick={() => onSelect(i)}
            style={{
              background: v.status === 'supported'
                ? 'rgba(16, 185, 129, 0.2)'
                : v.status === 'contradicted'
                  ? 'rgba(239, 68, 68, 0.2)'
                  : 'rgba(245, 158, 11, 0.2)',
              borderLeft: `4px solid ${v.status === 'supported' ? '#10b981'
                : v.status === 'contradicted' ? '#ef4444'
                  : '#f59e0b'
                }`,
              padding: '0.75rem',
              margin: '0.75rem 0',
              display: 'block',
              cursor: 'pointer',
              borderRadius: '4px',
              transition: 'all 0.2s',
              opacity: selectedIndex === i ? 1 : 0.85,
              transform: selectedIndex === i ? 'scale(1.02)' : 'scale(1)',
              boxShadow: selectedIndex === i ? '0 4px 12px rgba(0,0,0,0.3)' : 'none'
            }}
          >
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: '0.5rem' }}>
              {v.status === 'supported'
                ? <CheckCircle size={16} color="#10b981" style={{ marginTop: '0.2rem' }} />
                : v.status === 'contradicted'
                  ? <XCircle size={16} color="#ef4444" style={{ marginTop: '0.2rem' }} />
                  : <AlertCircle size={16} color="#f59e0b" style={{ marginTop: '0.2rem' }} />
              }
              <span style={{ flex: 1, fontSize: '0.875rem', lineHeight: 1.6 }}>
                {v.sentence}.
              </span>
            </div>
          </div>
        ))
      )}
    </div>
  </div>
);

export const EvidencePanel = ({ verification, index, onApplyFix }) => {
  if (index === null || !verification) {
    return (
      <div>
        <h3 style={{ marginBottom: '1rem', fontSize: '1.125rem', fontWeight: 600 }}>
          Evidence & Citation Report
        </h3>
        <div style={{
          background: 'rgba(30, 41, 59, 0.5)',
          border: '1px solid rgba(148, 163, 184, 0.2)',
          borderRadius: '8px',
          padding: '1.5rem',
          minHeight: '400px',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          color: '#64748b',
          fontSize: '0.875rem',
          textAlign: 'center'
        }}>
          <FileText size={48} color="#475569" style={{ marginBottom: '1rem' }} />
          <p style={{ margin: 0 }}>Click on any annotated sentence to view:</p>
          <ul style={{ marginTop: '0.5rem', textAlign: 'left', listStyle: 'none', padding: 0 }}>
            <li>✓ Why it was flagged</li>
            <li>✓ Source evidence location</li>
            <li>✓ Confidence level</li>
            <li>✓ One-click corrections</li>
          </ul>
        </div>
      </div>
    );
  }

  const v = verification;
  const statusColor = v.status === 'supported' ? '#10b981' : v.status === 'contradicted' ? '#ef4444' : '#f59e0b';
  const icon = v.status === 'supported'
    ? <CheckCircle size={20} color={statusColor} />
    : v.status === 'contradicted'
      ? <XCircle size={20} color={statusColor} />
      : <AlertCircle size={20} color={statusColor} />;

  return (
    <div>
      <h3 style={{ marginBottom: '1rem', fontSize: '1.125rem', fontWeight: 600 }}>
        Evidence & Citation Report
      </h3>
      <div style={{
        background: 'rgba(30, 41, 59, 0.5)',
        border: '1px solid rgba(148, 163, 184, 0.2)',
        borderRadius: '8px',
        padding: '1.5rem',
        minHeight: '400px',
        maxHeight: '600px',
        overflowY: 'auto'
      }}>
        <div style={{
          display: 'flex',
          alignItems: 'center',
          gap: '0.5rem',
          marginBottom: '1.5rem',
          padding: '1rem',
          background: `${statusColor}15`,
          borderRadius: '6px',
          border: `1px solid ${statusColor}30`
        }}>
          {icon}
          <span style={{ fontWeight: 600, textTransform: 'uppercase', fontSize: '0.875rem', flex: 1 }}>
            {v.status}
          </span>
          <div style={{ textAlign: 'right' }}>
            <div style={{ fontSize: '0.75rem', color: '#94a3b8' }}>Confidence</div>
            <div style={{ fontSize: '1.25rem', fontWeight: 700, color: statusColor }}>
              {Math.round(v.confidence * 100)}%
            </div>
          </div>
        </div>

        <DetailSection title="Claim Being Verified" content={v.sentence} icon="📝" />
        <DetailSection title="Why This Classification?" content={v.explanation} icon="💡" highlight />

        {v.evidence && (
          <div style={{ marginBottom: '1.5rem' }}>
            <h4 style={{
              fontSize: '0.875rem',
              fontWeight: 600,
              color: '#94a3b8',
              marginBottom: '0.75rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem'
            }}>
              <span>🔍</span>
              <span>Source Evidence (Exact Quote)</span>
            </h4>
            <div style={{
              background: 'rgba(59, 130, 246, 0.1)',
              padding: '1rem',
              borderRadius: '6px',
              borderLeft: '4px solid #3b82f6',
              fontStyle: 'italic',
              fontSize: '0.875rem',
              lineHeight: 1.6,
              color: '#e2e8f0'
            }}>
              "{v.evidence}"
            </div>
            {v.sourceLocation && (
              <div style={{
                marginTop: '0.5rem',
                fontSize: '0.75rem',
                color: '#94a3b8',
                fontStyle: 'italic'
              }}>
                📍 Location: {v.sourceLocation}
              </div>
            )}
          </div>
        )}

        {/* 🎯 ONE-CLICK FIX BUTTON (Actionable AI - Mentor's request) */}
        {v.correction && v.status === 'contradicted' && (
          <div>
            <h4 style={{
              fontSize: '0.875rem',
              fontWeight: 600,
              color: '#94a3b8',
              marginBottom: '0.75rem',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem'
            }}>
              <span>✏️</span>
              <span>Suggested Correction</span>
            </h4>
            <div style={{
              background: 'rgba(16, 185, 129, 0.1)',
              padding: '1rem',
              borderRadius: '6px',
              borderLeft: '4px solid #10b981',
              fontSize: '0.875rem',
              lineHeight: 1.6,
              color: '#e2e8f0',
              marginBottom: '0.75rem'
            }}>
              {v.correction}
            </div>

            {/* ONE-CLICK FIX BUTTON */}
            <button
              onClick={() => onApplyFix && onApplyFix(index, v.correction)}
              style={{
                width: '100%',
                padding: '0.75rem',
                background: 'linear-gradient(135deg, #10b981 0%, #059669 100%)',
                color: '#fff',
                border: 'none',
                borderRadius: '6px',
                fontSize: '0.875rem',
                fontWeight: 600,
                cursor: 'pointer',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '0.5rem',
                transition: 'all 0.2s',
                boxShadow: '0 2px 8px rgba(16, 185, 129, 0.3)'
              }}
              onMouseEnter={(e) => {
                e.target.style.transform = 'translateY(-2px)';
                e.target.style.boxShadow = '0 4px 12px rgba(16, 185, 129, 0.4)';
              }}
              onMouseLeave={(e) => {
                e.target.style.transform = 'translateY(0)';
                e.target.style.boxShadow = '0 2px 8px rgba(16, 185, 129, 0.3)';
              }}
            >
              <CheckCheck size={16} />
              Apply Fix to Document
            </button>

            <div style={{
              marginTop: '0.75rem',
              padding: '0.75rem',
              background: 'rgba(245, 158, 11, 0.1)',
              borderRadius: '4px',
              fontSize: '0.75rem',
              color: '#f59e0b',
              display: 'flex',
              alignItems: 'center',
              gap: '0.5rem'
            }}>
              <AlertCircle size={14} />
              <span>This replaces the hallucination with the corrected claim</span>
            </div>
          </div>
        )}

        {!v.evidence && v.status === 'unverifiable' && (
          <div style={{
            padding: '1rem',
            background: 'rgba(245, 158, 11, 0.1)',
            borderRadius: '6px',
            borderLeft: '4px solid #f59e0b',
            fontSize: '0.875rem',
            lineHeight: 1.6
          }}>
            ⚠️ This claim could not be verified against the provided source documents.
            Consider providing additional sources or flagging for manual review.
          </div>
        )}
      </div>
    </div>
  );
};

const DetailSection = ({ title, content, icon, highlight }) => (
  <div style={{ marginBottom: '1.5rem' }}>
    <h4 style={{
      fontSize: '0.875rem',
      fontWeight: 600,
      color: '#94a3b8',
      marginBottom: '0.75rem',
      display: 'flex',
      alignItems: 'center',
      gap: '0.5rem'
    }}>
      {icon && <span>{icon}</span>}
      <span>{title}</span>
    </h4>
    <p style={{
      margin: 0,
      fontSize: '0.875rem',
      lineHeight: 1.6,
      padding: highlight ? '0.75rem' : 0,
      background: highlight ? 'rgba(15, 23, 42, 0.5)' : 'transparent',
      borderRadius: highlight ? '4px' : 0,
      color: '#e2e8f0'
    }}>
      {content}
    </p>
  </div>
);

export const LoadingButton = ({ loading, onClick, disabled }) => (
  <button
    onClick={onClick}
    disabled={loading || disabled}
    style={{
      width: '100%',
      padding: '1rem',
      background: loading || disabled
        ? '#475569'
        : 'linear-gradient(135deg, #3b82f6 0%, #2563eb 100%)',
      color: '#fff',
      border: 'none',
      borderRadius: '8px',
      fontSize: '1rem',
      fontWeight: 600,
      cursor: loading || disabled ? 'not-allowed' : 'pointer',
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      gap: '0.5rem',
      marginBottom: '2rem',
      transition: 'all 0.2s',
      boxShadow: loading || disabled ? 'none' : '0 4px 12px rgba(59, 130, 246, 0.3)'
    }}
    onMouseEnter={(e) => {
      if (!loading && !disabled) {
        e.target.style.transform = 'translateY(-2px)';
        e.target.style.boxShadow = '0 6px 16px rgba(59, 130, 246, 0.4)';
      }
    }}
    onMouseLeave={(e) => {
      if (!loading && !disabled) {
        e.target.style.transform = 'translateY(0)';
        e.target.style.boxShadow = '0 4px 12px rgba(59, 130, 246, 0.3)';
      }
    }}
  >
    {loading && <Loader2 size={20} className="spin" />}
    {loading ? 'Analyzing Claims...' : 'Verify Content'}
  </button>
);