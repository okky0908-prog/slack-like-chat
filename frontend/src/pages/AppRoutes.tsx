import { Route, Routes } from 'react-router'
import { GuestOnly, RequireAuth } from '../components/MeGate'
import { useSignOutOnUnauthorized } from '../lib/auth'
import { AccountPage } from './AccountPage'
import { ActivityPage } from './ActivityPage'
import { ChannelsPage } from './ChannelsPage'
import { DmPage } from './DmPage'
import { HomePage } from './HomePage'
import { InvitePage } from './InvitePage'
import { LoginPage } from './LoginPage'
import { MembersPage } from './MembersPage'
import { NotFoundPage } from './NotFoundPage'
import { ProfilePage } from './ProfilePage'
import { SearchPage } from './SearchPage'
import { SignupPage } from './SignupPage'
import { ChannelPage, WorkspaceIndexPage } from './WorkspacePages'
import { WorkspaceSettingsPage } from './WorkspaceSettingsPage'

/** 画面の一覧と URL（docs/screens.md 2章） */
export function AppRoutes() {
  useSignOutOnUnauthorized()
  return (
    <Routes>
      <Route element={<GuestOnly />}>
        <Route path="/login" element={<LoginPage />} />
        <Route path="/signup" element={<SignupPage />} />
      </Route>
      <Route element={<RequireAuth />}>
        <Route path="/" element={<HomePage />} />
        <Route path="/w/:workspaceId" element={<WorkspaceIndexPage />} />
        <Route path="/w/:workspaceId/c/:channelId" element={<ChannelPage />} />
        <Route path="/w/:workspaceId/d/:dmId" element={<DmPage />} />
        <Route path="/w/:workspaceId/channels" element={<ChannelsPage />} />
        <Route path="/w/:workspaceId/members" element={<MembersPage />} />
        <Route path="/w/:workspaceId/activity" element={<ActivityPage />} />
        <Route path="/w/:workspaceId/search" element={<SearchPage />} />
        <Route path="/w/:workspaceId/settings" element={<WorkspaceSettingsPage />} />
        <Route path="/settings/profile" element={<ProfilePage />} />
        <Route path="/settings/account" element={<AccountPage />} />
      </Route>
      {/* ログインしていなくても開ける（S-03） */}
      <Route path="/invite/:token" element={<InvitePage />} />
      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  )
}
