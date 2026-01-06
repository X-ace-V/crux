import type { Message, SearchLog } from '../types/chat';

export const simulateSearchResponse = (
  userText: string, 
  setMessages: React.Dispatch<React.SetStateAction<Message[]>>, 
  setIsLoading: (loading: boolean) => void
) => {
    const userMsg: Message = { role: 'user', content: userText };
    setMessages(prev => [...prev, userMsg]);
    setIsLoading(true);

    setMessages(prev => [
        ...prev, 
        { role: 'agent', content: '', isStreaming: true, logs: [] }
    ]);

    const addLog = (newLog: SearchLog) => {
        setMessages(prev => {
            const newHistory = [...prev];
            const lastMsg = newHistory[newHistory.length - 1];
            if (lastMsg.role === 'agent') {
                newHistory[newHistory.length - 1] = {
                    ...lastMsg,
                    logs: [...(lastMsg.logs || []), newLog]
                };
            }
            return newHistory;
        });
    };

    // T+1s
    setTimeout(() => {
        addLog({ step: 'searching', content: userText });
    }, 1000);

    // T+2.5s - Added more sources for overlap demo
    setTimeout(() => {
        addLog({ 
            step: 'sources', 
            content: 'Sources found', 
            sources: [
                { title: 'NVIDIA Stock', url: 'https://finance.yahoo.com' },
                { title: 'NVIDIA Corp', url: 'https://www.nvidia.com' },
                { title: 'CNBC', url: 'https://www.cnbc.com' },
                { title: 'MarketWatch', url: 'https://www.marketwatch.com' }
            ] 
        });
    }, 2500);

    // T+4s
    setTimeout(() => {
        addLog({ step: 'searching', content: `${userText} market cap` });
    }, 4000);

    // T+5.5s - Added more sources
    setTimeout(() => {
        addLog({ 
            step: 'sources', 
            content: 'Sources found', 
            sources: [
                { title: 'Bloomberg', url: 'https://www.bloomberg.com' },
                { title: 'Reuters', url: 'https://www.reuters.com' },
                { title: 'Forbes', url: 'https://www.forbes.com' }
            ] 
        });
    }, 5500);

    // T+7s
    setTimeout(() => {
        const finalText = "Based on the search results, NVIDIA's performance has been strong due to high demand for AI chips. The stock has seen significant growth over the past year.";
        let currentText = "";
        
        const streamInterval = setInterval(() => {
            if (currentText.length < finalText.length) {
                currentText += finalText[currentText.length];
                setMessages(prev => {
                    const newHistory = [...prev];
                    const lastMsg = newHistory[newHistory.length - 1];
                    newHistory[newHistory.length - 1] = {
                        ...lastMsg,
                        content: currentText,
                    };
                    return newHistory;
                });
            } else {
                clearInterval(streamInterval);
                setIsLoading(false);
                setMessages(prev => {
                    const newHistory = [...prev];
                    const lastMsg = newHistory[newHistory.length - 1];
                    newHistory[newHistory.length - 1] = {
                        ...lastMsg,
                        isStreaming: false,
                    };
                    return newHistory;
                });
            }
        }, 30);
    }, 7000);
};