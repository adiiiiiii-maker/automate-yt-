/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React from 'react';
import { ErrorBoundary } from './components/ErrorBoundary';
import { StudioLayout } from './components/StudioLayout';
import { AnalyticsView } from './components/modules/AnalyticsView';
import { ApprovalDashboardView } from './components/modules/ApprovalDashboardView';
import { AutomationWorkflowView } from './components/modules/AutomationWorkflowView';
import { ChannelManagerView } from './components/modules/ChannelManagerView';
import { ContentResearchView } from './components/modules/ContentResearchView';
import { DashboardView } from './components/modules/DashboardView';
import { ScriptGeneratorView } from './components/modules/ScriptGeneratorView';
import { SeoStudioView } from './components/modules/SeoStudioView';
import { SettingsView } from './components/modules/SettingsView';
import { ThumbnailStudioView } from './components/modules/ThumbnailStudioView';
import { VideoCreatorView } from './components/modules/VideoCreatorView';
import { VideoPublishingView } from './components/modules/VideoPublishingView';
import { VoiceGeneratorView } from './components/modules/VoiceGeneratorView';
import { StudioProvider, useStudio } from './context/StudioContext';

function ActiveModuleRouter() {
  const { activeModule } = useStudio();

  switch (activeModule) {
    case 'dashboard':
      return <DashboardView />;
    case 'approval':
      return <ApprovalDashboardView />;
    case 'research':
      return <ContentResearchView />;
    case 'script':
      return <ScriptGeneratorView />;
    case 'voice':
      return <VoiceGeneratorView />;
    case 'video':
      return <VideoCreatorView />;
    case 'thumbnail':
      return <ThumbnailStudioView />;
    case 'seo':
      return <SeoStudioView />;
    case 'channel':
      return <ChannelManagerView />;
    case 'workflow':
      return <AutomationWorkflowView />;
    case 'publishing':
      return <VideoPublishingView />;
    case 'analytics':
      return <AnalyticsView />;
    case 'settings':
      return <SettingsView />;
    default:
      return <DashboardView />;
  }
}

export default function App() {
  return (
    <ErrorBoundary>
      <StudioProvider>
        <StudioLayout>
          <ActiveModuleRouter />
        </StudioLayout>
      </StudioProvider>
    </ErrorBoundary>
  );
}
