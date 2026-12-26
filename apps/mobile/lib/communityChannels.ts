// The cook's own channels, grouped by community: what the hub and the drawer
// both list. A community's channel list is fetched per community, so a new
// channel shows up wherever these are read, whichever screen is underneath.
import { listCommunityChannels, type CommunityBrief, type SpaceChannelBrief } from '@/lib/endpoints';

export type ChannelsByCommunity = Record<string, SpaceChannelBrief[]>;

/** Channels for every community the cook belongs to. One that fails to load
 *  lists nothing rather than hiding the others. */
export async function loadMyChannels(communities: CommunityBrief[]): Promise<ChannelsByCommunity> {
  const mine = communities.filter((c) => c.isMember);
  const lists = await Promise.all(mine.map(async (c) => {
    const rows = await listCommunityChannels(c.id).then((r) => r.data).catch(() => [] as SpaceChannelBrief[]);
    return [c.id, rows] as const;
  }));
  return Object.fromEntries(lists);
}
