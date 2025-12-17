import WelcomeInput from '../components/chat/WelcomeInput';

const ChatPage = () => {
  return (
    <div className="w-full h-full flex flex-col justify-center items-center">
      {/* 
        The design shows the Welcome/Input group roughly in the upper-middle.
        'justify-center' puts it dead center. 
        If you want it slightly higher like the design (Y:28/154), we can use -mt-20 or similar.
      */}
      <div className="-mt-20 w-full flex justify-center">
        <WelcomeInput />
      </div>
    </div>
  );
};

export default ChatPage;