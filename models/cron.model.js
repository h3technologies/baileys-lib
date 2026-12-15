import mongoose from 'mongoose'


const cronSchema = new mongoose.Schema({
    name: {
        type: String,
        required: true,
    },
    status: {
        type: Boolean,
        default: false,
    },
    runTime: {
        type: String,
        default: null,
    },
    processTime: {
        type: String,
        default: null,
    }
})




const Cron = mongoose.model('Cron', cronSchema);

export default Cron;