// The members of one conversation, on their own page: who is here, who is
// waiting, and adding or removing people.
import { useLocalSearchParams } from 'expo-router';
import UneatsTopBar from '@/components/UneatsTopBar';
import ChannelMembers from '@/components/community/ChannelMembers';
import { Screen } from '@/components/ui';

export default function ChannelMembersScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  return (
    <Screen topInset={false}>
      <UneatsTopBar channelId={id} />
      {id ? <ChannelMembers channelId={id} /> : null}
    </Screen>
  );
}
