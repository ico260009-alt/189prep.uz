// What the buttons of WeakTopics.jsx start: the request, and the useStartSet() key that marks the
// button as busy. topic: one of weak.topics, or null for a mixed set without a topic.
export const weakKey = (topic) => (topic ? `weak:${topic.subject}|${topic.topic}` : 'weak:mixed');
export const practiceBody = (topic, source = 'weak_topics') => (topic
  ? { examSystem: topic.examSystem, subject: topic.subject, topics: [topic.topic], count: 10, source }
  : { count: 10, source: 'diagnostic' });
