import { allPages } from 'content-collections';
import { readingList } from '../../../lib/reading';
import { readingFeed } from '../../../lib/reading-feed';

export function GET(): Response {
    return readingFeed(readingList(allPages));
}
